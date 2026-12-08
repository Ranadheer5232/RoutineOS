const PushSubscription = require("../models/PushSubscription");
const User = require("../models/User");
const {
  TIME_REGEX,
  isValidTimeZone,
  isVapidConfigured,
  dispatchDueReminders,
} = require("../utils/pushSchedulerUtils");

const isValidPushEndpoint = (endpoint) => {
  if (typeof endpoint !== "string" || !endpoint.trim()) return false;
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === "https:" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  } catch {
    return false;
  }
};

// =========================
// GET VAPID PUBLIC KEY
// =========================
const getVapidPublicKey = (req, res) => {
  const configured = isVapidConfigured();
  res.status(200).json({
    configured,
    publicKey: configured ? process.env.VAPID_PUBLIC_KEY : "",
  });
};

// =========================
// GET NOTIFICATION STATUS
// =========================
const getNotificationStatus = async (req, res) => {
  try {
    const subscriptions = await PushSubscription.find({
      user: req.user._id,
      active: true,
    });

    const prefs = req.user.notificationPreferences || {
      enabled: false,
      reminderTime: "09:00",
      timezone: "UTC",
    };

    res.status(200).json({
      vapidConfigured: isVapidConfigured(),
      subscriptionCount: subscriptions.length,
      preferences: {
        enabled: Boolean(prefs.enabled),
        reminderTime: prefs.reminderTime || "09:00",
        timezone: prefs.timezone || "UTC",
      },
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Notification status error:", error.message);
    }
    res.status(500).json({ message: "Failed to load notification status" });
  }
};

// =========================
// SUBSCRIBE PUSH
// =========================
const subscribePush = async (req, res) => {
  try {
    const { subscription, reminderTime, timezone } = req.body || {};

    if (
      !subscription ||
      typeof subscription !== "object" ||
      !isValidPushEndpoint(subscription.endpoint) ||
      !subscription.keys ||
      typeof subscription.keys.p256dh !== "string" ||
      !subscription.keys.p256dh.trim() ||
      typeof subscription.keys.auth !== "string" ||
      !subscription.keys.auth.trim()
    ) {
      return res.status(400).json({
        message: "Valid push subscription (endpoint and keys) is required",
      });
    }

    if (reminderTime !== undefined && !TIME_REGEX.test(String(reminderTime))) {
      return res.status(400).json({
        message: "Reminder time must be in HH:MM 24-hour format",
      });
    }

    if (timezone !== undefined && !isValidTimeZone(timezone)) {
      return res.status(400).json({
        message: "Invalid IANA timezone",
      });
    }

    await PushSubscription.findOneAndUpdate(
      { user: req.user._id, endpoint: subscription.endpoint.trim() },
      {
        $set: {
          keys: {
            p256dh: subscription.keys.p256dh.trim(),
            auth: subscription.keys.auth.trim(),
          },
          userAgent: String(req.get("User-Agent") || "").slice(0, 300),
          active: true,
        },
      },
      { upsert: true, new: true }
    );

    const user = await User.findById(req.user._id);
    if (user) {
      const current = user.notificationPreferences || {};
      user.notificationPreferences = {
        enabled: true,
        reminderTime: reminderTime || current.reminderTime || "09:00",
        timezone: timezone || current.timezone || "UTC",
      };
      await user.save();
    }

    res.status(201).json({
      message: "Push notifications enabled",
      preferences: user?.notificationPreferences || {
        enabled: true,
        reminderTime: reminderTime || "09:00",
        timezone: timezone || "UTC",
      },
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Subscribe push error:", error.message);
    }
    res.status(500).json({ message: "Failed to register push subscription" });
  }
};

// =========================
// UNSUBSCRIBE PUSH
// =========================
const unsubscribePush = async (req, res) => {
  try {
    const { endpoint } = req.body || {};

    if (typeof endpoint === "string" && endpoint.trim()) {
      await PushSubscription.deleteOne({
        user: req.user._id,
        endpoint: endpoint.trim(),
      });
    } else {
      await PushSubscription.deleteMany({ user: req.user._id });
    }

    const remaining = await PushSubscription.find({
      user: req.user._id,
      active: true,
    });

    const user = await User.findById(req.user._id);
    if (user && remaining.length === 0) {
      user.notificationPreferences = {
        ...(user.notificationPreferences || {}),
        enabled: false,
      };
      await user.save();
    }

    res.status(200).json({
      message: "Push subscription removed",
      subscriptionCount: remaining.length,
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Unsubscribe push error:", error.message);
    }
    res.status(500).json({ message: "Failed to remove push subscription" });
  }
};

// =========================
// UPDATE PREFERENCES
// =========================
const updatePreferences = async (req, res) => {
  try {
    const { enabled, reminderTime, timezone } = req.body || {};

    if (enabled !== undefined && typeof enabled !== "boolean") {
      return res.status(400).json({ message: "enabled must be a boolean" });
    }

    if (reminderTime !== undefined && !TIME_REGEX.test(String(reminderTime))) {
      return res.status(400).json({
        message: "Reminder time must be in HH:MM 24-hour format",
      });
    }

    if (timezone !== undefined && !isValidTimeZone(timezone)) {
      return res.status(400).json({
        message: "Invalid IANA timezone",
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const current = user.notificationPreferences || {};
    user.notificationPreferences = {
      enabled: enabled !== undefined ? enabled : Boolean(current.enabled),
      reminderTime: reminderTime || current.reminderTime || "09:00",
      timezone: timezone || current.timezone || "UTC",
    };

    await user.save();

    res.status(200).json({
      message: "Notification preferences updated",
      preferences: user.notificationPreferences,
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Update preferences error:", error.message);
    }
    res.status(500).json({ message: "Failed to update notification preferences" });
  }
};

// =========================
// DISPATCH DUE REMINDERS (SCHEDULER ENDPOINT)
// =========================
const dispatchReminders = async (req, res) => {
  try {
    const summary = await dispatchDueReminders();
    res.status(200).json({
      message: "Reminder dispatch completed",
      ...summary,
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Dispatch reminders error:", error.message);
    }
    if (error.message === "VAPID keys are not configured") {
      return res.status(503).json({ message: "VAPID keys are not configured" });
    }
    res.status(500).json({ message: "Failed to dispatch reminders" });
  }
};

module.exports = {
  getVapidPublicKey,
  getNotificationStatus,
  subscribePush,
  unsubscribePush,
  updatePreferences,
  dispatchReminders,
};
