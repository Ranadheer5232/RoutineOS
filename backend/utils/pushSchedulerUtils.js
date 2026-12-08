const crypto = require("crypto");
const webpush = require("web-push");
const User = require("../models/User");
const Routine = require("../models/Routine");
const PushSubscription = require("../models/PushSubscription");
const PushDeliveryLog = require("../models/PushDeliveryLog");
const { isRoutineScheduledForDate } = require("./routineUtils");

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

const isValidTimeZone = (tz) => {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
};

/**
 * Returns { date: "YYYY-MM-DD", time: "HH:MM", minutesSinceMidnight: number }
 * in the user's IANA timezone, automatically handling DST transitions.
 */
const getUserLocalDateTime = (now = new Date(), timeZone = "UTC") => {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value || "00";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  const minute = Number(get("minute"));

  return {
    date: `${year}-${month}-${day}`,
    time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    minutesSinceMidnight: hour * 60 + minute,
  };
};

/**
 * Checks whether a reminder scheduled at reminderTime ("HH:MM") is due
 * within [targetMinutes, targetMinutes + windowMinutes] in the user's local day.
 * Supports catch-up delivery if a cron tick was delayed.
 */
const isReminderDue = (localMinutes, reminderTime, windowMinutes = 120) => {
  if (typeof reminderTime !== "string" || !TIME_REGEX.test(reminderTime)) {
    return false;
  }
  const [h, m] = reminderTime.split(":").map(Number);
  const targetMinutes = h * 60 + m;
  return localMinutes >= targetMinutes && localMinutes <= targetMinutes + windowMinutes;
};

/**
 * Counts remaining (incomplete) tasks scheduled for a user's local date.
 */
const countRemainingTasksForDate = (routines, localDate, timeZone = "UTC") => {
  let remaining = 0;

  for (const routine of routines) {
    if (routine.createdAt) {
      const createdLocal = getUserLocalDateTime(new Date(routine.createdAt), timeZone).date;
      if (createdLocal > localDate) continue;
    }

    if (!isRoutineScheduledForDate(routine, localDate)) {
      continue;
    }

    for (const task of routine.tasks || []) {
      if (!(task.completedDates || []).includes(localDate)) {
        remaining++;
      }
    }
  }

  return remaining;
};

const isVapidConfigured = () =>
  Boolean(
    process.env.VAPID_PUBLIC_KEY &&
      process.env.VAPID_PRIVATE_KEY &&
      process.env.VAPID_SUBJECT
  );

const configureVapid = () => {
  if (!isVapidConfigured()) return false;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT,
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  return true;
};

/**
 * Sends a push notification with retry on transient 5xx/network errors.
 * Cleans up expired/gone subscriptions (404 / 410).
 */
const sendWithRetry = async (
  pushClient,
  subscription,
  payloadString,
  { maxAttempts = 3, baseDelayMs = 200 } = {}
) => {
  let attempts = 0;
  let lastError = null;

  while (attempts < maxAttempts) {
    attempts++;
    try {
      await pushClient.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: subscription.keys,
        },
        payloadString
      );
      return { ok: true, expired: false, attempts, error: "" };
    } catch (err) {
      const statusCode = err?.statusCode;
      lastError = err?.message || "Push delivery error";

      // 404 / 410 means subscription is expired or unsubscribed -> do not retry
      if (statusCode === 404 || statusCode === 410) {
        return { ok: false, expired: true, attempts, error: lastError };
      }

      // 4xx client errors (other than 429) are permanent -> do not retry
      if (statusCode && statusCode >= 400 && statusCode < 500 && statusCode !== 429) {
        return { ok: false, expired: false, attempts, error: lastError };
      }

      if (attempts < maxAttempts && baseDelayMs > 0) {
        await new Promise((r) => setTimeout(r, baseDelayMs * attempts));
      }
    }
  }

  return { ok: false, expired: false, attempts, error: lastError || "Push delivery failed" };
};

const DEFAULT_STALE_LOCK_MS = 5 * 60 * 1000;

const getStaleLockMs = (overrideMs) => {
  if (typeof overrideMs === "number" && Number.isFinite(overrideMs) && overrideMs >= 0) {
    return overrideMs;
  }
  const envVal = Number(process.env.PUSH_LOCK_TTL_MS);
  if (Number.isFinite(envVal) && envVal >= 10000) {
    return envVal;
  }
  return DEFAULT_STALE_LOCK_MS;
};

/**
 * Atomically claims a delivery slot for (user, date, reminderTime) with a unique lockToken.
 * Concurrent workers cannot send duplicate reminders, and stale "in_progress" locks
 * (> staleLockMs) can be reclaimed without resetting deliveredEndpoints.
 */
const claimDeliverySlot = async (
  userId,
  date,
  reminderTime,
  now,
  staleLockMs = getStaleLockMs()
) => {
  const staleCutoff = new Date(now.getTime() - staleLockMs);
  const lockToken = crypto.randomUUID();

  // 1. Try claiming an existing retryable or stale log atomically (never "sent")
  const reclaimed = await PushDeliveryLog.findOneAndUpdate(
    {
      user: userId,
      date,
      reminderTime,
      $or: [
        { status: { $in: ["failed", "partial"] } },
        { status: "in_progress", lockedAt: { $lt: staleCutoff } },
      ],
    },
    {
      $set: { status: "in_progress", lockedAt: now, lockToken },
    },
    { new: true }
  );

  if (reclaimed) {
    return { claimed: true, lockToken, log: reclaimed };
  }

  // 2. Check if already sent or actively in_progress
  const existing = await PushDeliveryLog.findOne({
    user: userId,
    date,
    reminderTime,
  });

  if (existing) {
    return { claimed: false, lockToken: null, log: existing };
  }

  // 3. Insert new lock; unique index prevents concurrent double-claim (E11000)
  try {
    const created = await PushDeliveryLog.create({
      user: userId,
      date,
      reminderTime,
      status: "in_progress",
      lockedAt: now,
      lockToken,
      deliveredEndpoints: [],
      attempts: 0,
      sentCount: 0,
      lastError: "",
      sentAt: now,
    });
    return { claimed: true, lockToken, log: created };
  } catch (err) {
    if (err && err.code === 11000) {
      return { claimed: false, lockToken: null, log: null };
    }
    throw err;
  }
};

/**
 * Dispatches due reminders across all users with enabled notifications.
 * Dependency-injectable for isolated unit testing.
 */
const dispatchDueReminders = async ({
  now = new Date(),
  windowMinutes = 120,
  staleLockMs,
  pushClient = webpush,
  retryOptions = { maxAttempts: 3, baseDelayMs: 200 },
  skipVapidConfig = false,
} = {}) => {
  if (!skipVapidConfig) {
    if (!configureVapid()) {
      throw new Error("VAPID keys are not configured");
    }
  }

  const effectiveStaleLockMs = getStaleLockMs(staleLockMs);

  const users = await User.find({ "notificationPreferences.enabled": true }).select(
    "_id name notificationPreferences"
  );

  const summary = {
    processedUsers: 0,
    sentCount: 0,
    skippedCount: 0,
    failedCount: 0,
    cleanedUpSubscriptions: 0,
    lockLostCount: 0,
  };

  for (const user of users) {
    summary.processedUsers++;
    const prefs = user.notificationPreferences || {};
    const timeZone = prefs.timezone || "UTC";
    const reminderTime = prefs.reminderTime || "09:00";

    const local = getUserLocalDateTime(now, timeZone);

    if (!isReminderDue(local.minutesSinceMidnight, reminderTime, windowMinutes)) {
      summary.skippedCount++;
      continue;
    }

    const routines = await Routine.find({ user: user._id });
    const remainingTasks = countRemainingTasksForDate(routines, local.date, timeZone);

    if (remainingTasks === 0) {
      summary.skippedCount++;
      continue;
    }

    const subscriptions = await PushSubscription.find({
      user: user._id,
      active: true,
    });

    if (!subscriptions || subscriptions.length === 0) {
      summary.skippedCount++;
      continue;
    }

    const claim = await claimDeliverySlot(
      user._id,
      local.date,
      reminderTime,
      now,
      effectiveStaleLockMs
    );
    if (!claim.claimed) {
      summary.skippedCount++;
      continue;
    }

    const { lockToken } = claim;
    const deliveredSet = new Set(claim.log?.deliveredEndpoints || []);
    const pendingSubscriptions = subscriptions.filter(
      (sub) => !deliveredSet.has(sub.endpoint)
    );

    if (pendingSubscriptions.length === 0) {
      await PushDeliveryLog.findOneAndUpdate(
        {
          user: user._id,
          date: local.date,
          reminderTime,
          status: "in_progress",
          lockToken,
        },
        { $set: { status: "sent", lockToken: null, sentAt: now } }
      );
      summary.skippedCount++;
      continue;
    }

    const payloadString = JSON.stringify({
      title: "RoutineOS Daily Reminder ⏰",
      body: `You have ${remainingTasks} routine task${
        remainingTasks > 1 ? "s" : ""
      } remaining today. Keep your streak alive!`,
      url: "/dashboard",
      date: local.date,
    });

    let newlySent = 0;
    let totalAttempts = 0;
    let lastError = "";
    let lostOwnership = false;

    for (const sub of pendingSubscriptions) {
      // Verify we still hold the lock before sending to the next device
      const stillOwned = await PushDeliveryLog.findOne({
        user: user._id,
        date: local.date,
        reminderTime,
        status: "in_progress",
        lockToken,
      });

      if (!stillOwned) {
        lostOwnership = true;
        break;
      }

      const result = await sendWithRetry(pushClient, sub, payloadString, retryOptions);
      totalAttempts = Math.max(totalAttempts, result.attempts);

      if (result.ok) {
        newlySent++;
        deliveredSet.add(sub.endpoint);

        // Persist delivered endpoint immediately conditioned on lockToken ownership
        const persisted = await PushDeliveryLog.findOneAndUpdate(
          {
            user: user._id,
            date: local.date,
            reminderTime,
            status: "in_progress",
            lockToken,
          },
          {
            $addToSet: { deliveredEndpoints: sub.endpoint },
            $set: { sentAt: now },
          },
          { new: true }
        );

        if (!persisted) {
          lostOwnership = true;
          break;
        }
      } else {
        lastError = result.error;
        if (result.expired) {
          await PushSubscription.deleteOne({ _id: sub._id });
          summary.cleanedUpSubscriptions++;
        }
      }
    }

    if (lostOwnership) {
      summary.lockLostCount++;
      continue;
    }

    const allAttemptedCount = pendingSubscriptions.length;
    const status =
      newlySent === allAttemptedCount
        ? "sent"
        : newlySent > 0 || deliveredSet.size > 0
          ? "partial"
          : "failed";

    const finalized = await PushDeliveryLog.findOneAndUpdate(
      {
        user: user._id,
        date: local.date,
        reminderTime,
        status: "in_progress",
        lockToken,
      },
      {
        $set: {
          status,
          lockToken: null,
          sentCount: deliveredSet.size,
          deliveredEndpoints: Array.from(deliveredSet),
          lastError,
          sentAt: now,
        },
        $inc: { attempts: totalAttempts },
      },
      { new: true }
    );

    if (!finalized) {
      summary.lockLostCount++;
      continue;
    }

    if (newlySent > 0) {
      summary.sentCount++;
    } else {
      summary.failedCount++;
    }
  }

  return summary;
};

module.exports = {
  TIME_REGEX,
  isValidTimeZone,
  getUserLocalDateTime,
  isReminderDue,
  countRemainingTasksForDate,
  isVapidConfigured,
  configureVapid,
  sendWithRetry,
  dispatchDueReminders,
};
