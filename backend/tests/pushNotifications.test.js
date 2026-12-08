const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-key-for-push-tests";
process.env.CLIENT_URL = "http://localhost:5173";

const User = require("../models/User");
const Routine = require("../models/Routine");
const PushSubscription = require("../models/PushSubscription");
const PushDeliveryLog = require("../models/PushDeliveryLog");
const {
  getUserLocalDateTime,
  isReminderDue,
  dispatchDueReminders,
} = require("../utils/pushSchedulerUtils");
const app = require("../server");

let server;
let baseUrl;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test("Timezone-aware local date/time calculation handles DST and date boundaries", () => {
  // 2026-07-15T12:00:00Z -> EDT (UTC-4) = 08:00, IST (UTC+5:30) = 17:30
  const summerUtc = new Date("2026-07-15T12:00:00.000Z");
  const nySummer = getUserLocalDateTime(summerUtc, "America/New_York");
  assert.equal(nySummer.date, "2026-07-15");
  assert.equal(nySummer.time, "08:00");

  // 2026-01-15T12:00:00Z -> EST (UTC-5) = 07:00
  const winterUtc = new Date("2026-01-15T12:00:00.000Z");
  const nyWinter = getUserLocalDateTime(winterUtc, "America/New_York");
  assert.equal(nyWinter.time, "07:00");

  // Date boundary: 2026-12-08T20:00:00Z is Dec 9 01:30 in Asia/Kolkata
  const boundaryUtc = new Date("2026-12-08T20:00:00.000Z");
  const ist = getUserLocalDateTime(boundaryUtc, "Asia/Kolkata");
  assert.equal(ist.date, "2026-12-09");
  assert.equal(ist.time, "01:30");
});

test("isReminderDue enforces scheduled time and catch-up window", () => {
  assert.equal(isReminderDue(8 * 60 + 59, "09:00", 120), false);
  assert.equal(isReminderDue(9 * 60, "09:00", 120), true);
  assert.equal(isReminderDue(10 * 60 + 30, "09:00", 120), true);
  assert.equal(isReminderDue(11 * 60 + 1, "09:00", 120), false);
});

test("Notification API enforces auth, CSRF, payload validation, and VAPID secret protection", async () => {
  const userId = new mongoose.Types.ObjectId();
  const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: "1h" });
  const csrfToken = "e".repeat(64);
  const cookieHeader = `routineos_token=${token}; routineos_csrf=${csrfToken}`;

  const mockUser = {
    _id: userId,
    name: "Push User",
    email: "push@example.com",
    notificationPreferences: { enabled: false, reminderTime: "09:00", timezone: "UTC" },
    save: async () => mockUser,
  };
  const subs = [];

  const origFindById = User.findById;
  const origSubFind = PushSubscription.find;
  const origSubUpsert = PushSubscription.findOneAndUpdate;
  const origSubDelOne = PushSubscription.deleteOne;

  User.findById = () => {
    const p = Promise.resolve(mockUser);
    p.select = async () => mockUser;
    return p;
  };
  PushSubscription.find = async ({ user }) =>
    subs.filter((s) => String(s.user) === String(user));
  PushSubscription.findOneAndUpdate = async ({ user, endpoint }, update) => {
    const existing = subs.find(
      (s) => String(s.user) === String(user) && s.endpoint === endpoint
    );
    if (existing) {
      Object.assign(existing, update.$set);
      return existing;
    }
    const created = { _id: new mongoose.Types.ObjectId(), user, endpoint, ...update.$set };
    subs.push(created);
    return created;
  };
  PushSubscription.deleteOne = async ({ user, endpoint }) => {
    const idx = subs.findIndex(
      (s) => String(s.user) === String(user) && s.endpoint === endpoint
    );
    if (idx !== -1) subs.splice(idx, 1);
  };

  const origPub = process.env.VAPID_PUBLIC_KEY;
  const origPriv = process.env.VAPID_PRIVATE_KEY;
  const origSubj = process.env.VAPID_SUBJECT;
  process.env.VAPID_PUBLIC_KEY = "BFakePublicKeyForTesting";
  process.env.VAPID_PRIVATE_KEY = "SUPER_SECRET_PRIVATE_KEY_DO_NOT_LEAK";
  process.env.VAPID_SUBJECT = "mailto:test@example.com";

  try {
    // 1. Unauthenticated subscribe -> 401
    const unauth = await fetch(`${baseUrl}/api/notifications/status`);
    assert.equal(unauth.status, 401);

    // 2. Subscribe without CSRF -> 403
    const noCsrf = await fetch(`${baseUrl}/api/notifications/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({}),
    });
    assert.equal(noCsrf.status, 403);

    // 3. Invalid subscription payload -> 400
    const badSub = await fetch(`${baseUrl}/api/notifications/subscribe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ subscription: { endpoint: "not-a-url" } }),
    });
    assert.equal(badSub.status, 400);

    // 4. Valid subscribe -> 201
    const okSub = await fetch(`${baseUrl}/api/notifications/subscribe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
          keys: { p256dh: "p256dh-key", auth: "auth-key" },
        },
        reminderTime: "08:30",
        timezone: "Asia/Kolkata",
      }),
    });
    assert.equal(okSub.status, 201);

    // 5. VAPID public key endpoint never exposes private key
    const keyRes = await fetch(`${baseUrl}/api/notifications/vapid-public-key`, {
      headers: { Cookie: cookieHeader },
    });
    const keyText = await keyRes.text();
    assert.equal(keyRes.status, 200);
    assert.equal(keyText.includes("SUPER_SECRET_PRIVATE_KEY"), false);

    // 6. Invalid timezone in preferences -> 400
    const badTz = await fetch(`${baseUrl}/api/notifications/preferences`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ timezone: "Invalid/Zone" }),
    });
    assert.equal(badTz.status, 400);

    // 7. Unsubscribe removes subscription
    const delSub = await fetch(`${baseUrl}/api/notifications/subscribe`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
      }),
    });
    assert.equal(delSub.status, 200);
    const delData = await delSub.json();
    assert.equal(delData.subscriptionCount, 0);
  } finally {
    User.findById = origFindById;
    PushSubscription.find = origSubFind;
    PushSubscription.findOneAndUpdate = origSubUpsert;
    PushSubscription.deleteOne = origSubDelOne;
    process.env.VAPID_PUBLIC_KEY = origPub;
    process.env.VAPID_PRIVATE_KEY = origPriv;
    process.env.VAPID_SUBJECT = origSubj;
  }
});

test("Scheduler endpoint requires valid X-Scheduler-Secret", async () => {
  const origSecret = process.env.SCHEDULER_SECRET;

  try {
    process.env.SCHEDULER_SECRET = "";
    const noConfigRes = await fetch(`${baseUrl}/api/notifications/dispatch`, {
      method: "POST",
    });
    assert.equal(noConfigRes.status, 503);

    process.env.SCHEDULER_SECRET = "scheduler-secret-123";
    const badSecretRes = await fetch(`${baseUrl}/api/notifications/dispatch`, {
      method: "POST",
      headers: { "X-Scheduler-Secret": "wrong-secret" },
    });
    assert.equal(badSecretRes.status, 401);
  } finally {
    process.env.SCHEDULER_SECRET = origSecret;
  }
});

test("dispatchDueReminders delivers, prevents duplicates, retries transient errors, and cleans 410 expired subscriptions", async () => {
  const userId = new mongoose.Types.ObjectId();
  const logs = [];
  const subs = [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/valid",
      keys: { p256dh: "k1", auth: "a1" },
      active: true,
    },
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/expired",
      keys: { p256dh: "k2", auth: "a2" },
      active: true,
    },
  ];

  const origUserFind = User.find;
  const origRoutineFind = Routine.find;
  const origSubFind = PushSubscription.find;
  const origSubDelOne = PushSubscription.deleteOne;
  const origLogFindOne = PushDeliveryLog.findOne;
  const origLogCreate = PushDeliveryLog.create;
  const origLogUpsert = PushDeliveryLog.findOneAndUpdate;

  User.find = () => ({
    select: async () => [
      {
        _id: userId,
        name: "Reminder User",
        notificationPreferences: {
          enabled: true,
          reminderTime: "09:00",
          timezone: "UTC",
        },
      },
    ],
  });
  Routine.find = async () => [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      frequency: "daily",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [{ title: "Meditate", completedDates: [] }],
    },
  ];
  PushSubscription.find = async () => [...subs];
  PushSubscription.deleteOne = async ({ _id }) => {
    const idx = subs.findIndex((s) => String(s._id) === String(_id));
    if (idx !== -1) subs.splice(idx, 1);
  };
  PushDeliveryLog.findOne = async ({ user, date, reminderTime }) =>
    logs.find(
      (l) =>
        String(l.user) === String(user) &&
        l.date === date &&
        l.reminderTime === reminderTime
    ) || null;
  PushDeliveryLog.create = async (doc) => {
    const exists = logs.find(
      (l) =>
        String(l.user) === String(doc.user) &&
        l.date === doc.date &&
        l.reminderTime === doc.reminderTime
    );
    if (exists) {
      const dup = new Error("Duplicate");
      dup.code = 11000;
      throw dup;
    }
    logs.push(doc);
    return doc;
  };
  PushDeliveryLog.findOneAndUpdate = async (filter, update) => {
    const existing = logs.find(
      (l) =>
        String(l.user) === String(filter.user) &&
        l.date === filter.date &&
        l.reminderTime === filter.reminderTime
    );
    if (!existing) return null;
    if (filter.$or) {
      const canReclaim =
        existing.status === "failed" ||
        existing.status === "partial" ||
        (existing.status === "in_progress" &&
          existing.lockedAt < filter.$or[1].lockedAt.$lt);
      if (!canReclaim) return null;
    }
    if (update.$set) Object.assign(existing, update.$set);
    if (update.$inc?.attempts) existing.attempts = (existing.attempts || 0) + update.$inc.attempts;
    return existing;
  };

  let validAttempts = 0;
  const sentPayloads = [];
  const mockPushClient = {
    sendNotification: async (sub, payload) => {
      if (sub.endpoint.includes("expired")) {
        const err = new Error("Gone");
        err.statusCode = 410;
        throw err;
      }
      validAttempts++;
      if (validAttempts === 1) {
        const err = new Error("Temporary 503");
        err.statusCode = 503;
        throw err;
      }
      sentPayloads.push(JSON.parse(payload));
    },
  };

  try {
    const now = new Date("2026-12-08T09:15:00.000Z");

    // Run 1: sends to valid (after 1 retry), deletes expired 410 subscription
    const first = await dispatchDueReminders({
      now,
      pushClient: mockPushClient,
      retryOptions: { maxAttempts: 3, baseDelayMs: 1 },
      skipVapidConfig: true,
    });
    assert.equal(first.sentCount, 1);
    assert.equal(first.cleanedUpSubscriptions, 1);
    assert.equal(subs.length, 1);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].url, "/dashboard");

    // Mark log as "sent" to simulate full delivery & test idempotency
    logs[0].status = "sent";

    // Run 2 on same local date: skipped (no duplicate notification!)
    const second = await dispatchDueReminders({
      now,
      pushClient: mockPushClient,
      retryOptions: { maxAttempts: 3, baseDelayMs: 1 },
      skipVapidConfig: true,
    });
    assert.equal(second.sentCount, 0);
    assert.equal(second.skippedCount, 1);
    assert.equal(sentPayloads.length, 1);
  } finally {
    User.find = origUserFind;
    Routine.find = origRoutineFind;
    PushSubscription.find = origSubFind;
    PushSubscription.deleteOne = origSubDelOne;
    PushDeliveryLog.findOne = origLogFindOne;
    PushDeliveryLog.create = origLogCreate;
    PushDeliveryLog.findOneAndUpdate = origLogUpsert;
  }
});

test("Multi-device partial failure retries only failed devices without duplicating delivered devices", async () => {
  const userId = new mongoose.Types.ObjectId();
  const logs = [];
  const subs = [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/dev1",
      keys: { p256dh: "k1", auth: "a1" },
      active: true,
    },
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/dev2",
      keys: { p256dh: "k2", auth: "a2" },
      active: true,
    },
  ];

  const origUserFind = User.find;
  const origRoutineFind = Routine.find;
  const origSubFind = PushSubscription.find;
  const origLogFindOne = PushDeliveryLog.findOne;
  const origLogCreate = PushDeliveryLog.create;
  const origLogUpsert = PushDeliveryLog.findOneAndUpdate;

  User.find = () => ({
    select: async () => [
      {
        _id: userId,
        name: "Multi Device User",
        notificationPreferences: { enabled: true, reminderTime: "09:00", timezone: "UTC" },
      },
    ],
  });
  Routine.find = async () => [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      frequency: "daily",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [{ title: "Hydrate", completedDates: [] }],
    },
  ];
  PushSubscription.find = async () => [...subs];
  PushDeliveryLog.findOne = async ({ user, date, reminderTime }) =>
    logs.find(
      (l) =>
        String(l.user) === String(user) &&
        l.date === date &&
        l.reminderTime === reminderTime
    ) || null;
  PushDeliveryLog.create = async (doc) => {
    logs.push(doc);
    return doc;
  };
  PushDeliveryLog.findOneAndUpdate = async (filter, update) => {
    const existing = logs.find(
      (l) =>
        String(l.user) === String(filter.user) &&
        l.date === filter.date &&
        l.reminderTime === filter.reminderTime
    );
    if (!existing) return null;
    if (filter.$or) {
      const canReclaim =
        existing.status === "failed" ||
        existing.status === "partial" ||
        (existing.status === "in_progress" &&
          existing.lockedAt < filter.$or[1].lockedAt.$lt);
      if (!canReclaim) return null;
    }
    if (update.$set) Object.assign(existing, update.$set);
    return existing;
  };

  let failDev2 = true;
  const deliveries = [];
  const mockPushClient = {
    sendNotification: async (sub) => {
      if (sub.endpoint.endsWith("/dev2") && failDev2) {
        const err = new Error("503 Unavailable");
        err.statusCode = 503;
        throw err;
      }
      deliveries.push(sub.endpoint);
    },
  };

  try {
    const now = new Date("2026-12-08T09:10:00.000Z");

    // Run 1: dev1 succeeds, dev2 fails -> partial
    const run1 = await dispatchDueReminders({
      now,
      pushClient: mockPushClient,
      retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
      skipVapidConfig: true,
    });
    assert.equal(run1.sentCount, 1);
    assert.equal(logs[0].status, "partial");
    assert.deepEqual(logs[0].deliveredEndpoints, ["https://push.example/dev1"]);

    // Run 2: dev2 recovers -> ONLY dev2 receives notification (dev1 NOT duplicated!)
    failDev2 = false;
    const run2 = await dispatchDueReminders({
      now,
      pushClient: mockPushClient,
      retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
      skipVapidConfig: true,
    });
    assert.equal(run2.sentCount, 1);
    assert.equal(logs[0].status, "sent");
    assert.deepEqual(deliveries, [
      "https://push.example/dev1",
      "https://push.example/dev2",
    ]);
  } finally {
    User.find = origUserFind;
    Routine.find = origRoutineFind;
    PushSubscription.find = origSubFind;
    PushDeliveryLog.findOne = origLogFindOne;
    PushDeliveryLog.create = origLogCreate;
    PushDeliveryLog.findOneAndUpdate = origLogUpsert;
  }
});

test("Concurrent scheduler workers cannot send duplicate notifications and stale locks are reclaimed", async () => {
  const userId = new mongoose.Types.ObjectId();
  const logs = [];
  const subs = [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/concurrent",
      keys: { p256dh: "k1", auth: "a1" },
      active: true,
    },
  ];

  const origUserFind = User.find;
  const origRoutineFind = Routine.find;
  const origSubFind = PushSubscription.find;
  const origLogFindOne = PushDeliveryLog.findOne;
  const origLogCreate = PushDeliveryLog.create;
  const origLogUpsert = PushDeliveryLog.findOneAndUpdate;

  User.find = () => ({
    select: async () => [
      {
        _id: userId,
        name: "Concurrent User",
        notificationPreferences: { enabled: true, reminderTime: "09:00", timezone: "UTC" },
      },
    ],
  });
  Routine.find = async () => [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      frequency: "daily",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [{ title: "Walk", completedDates: [] }],
    },
  ];
  PushSubscription.find = async () => [...subs];
  PushDeliveryLog.findOne = async ({ user, date, reminderTime }) =>
    logs.find(
      (l) =>
        String(l.user) === String(user) &&
        l.date === date &&
        l.reminderTime === reminderTime
    ) || null;
  PushDeliveryLog.create = async (doc) => {
    const exists = logs.find(
      (l) =>
        String(l.user) === String(doc.user) &&
        l.date === doc.date &&
        l.reminderTime === doc.reminderTime
    );
    if (exists) {
      const dup = new Error("Duplicate key");
      dup.code = 11000;
      throw dup;
    }
    logs.push(doc);
    return doc;
  };
  PushDeliveryLog.findOneAndUpdate = async (filter, update) => {
    const existing = logs.find(
      (l) =>
        String(l.user) === String(filter.user) &&
        l.date === filter.date &&
        l.reminderTime === filter.reminderTime
    );
    if (!existing) return null;
    if (filter.$or) {
      const canReclaim =
        existing.status === "failed" ||
        existing.status === "partial" ||
        (existing.status === "in_progress" &&
          existing.lockedAt < filter.$or[1].lockedAt.$lt);
      if (!canReclaim) return null;
    }
    if (update.$set) Object.assign(existing, update.$set);
    return existing;
  };

  let sendCount = 0;
  const mockPushClient = {
    sendNotification: async () => {
      await new Promise((r) => setTimeout(r, 15));
      sendCount++;
    },
  };

  try {
    const now = new Date("2026-12-08T09:10:00.000Z");

    // Two concurrent workers race -> only 1 sends!
    const [resA, resB] = await Promise.all([
      dispatchDueReminders({
        now,
        pushClient: mockPushClient,
        retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
        skipVapidConfig: true,
      }),
      dispatchDueReminders({
        now,
        pushClient: mockPushClient,
        retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
        skipVapidConfig: true,
      }),
    ]);

    assert.equal(sendCount, 1);
    assert.equal(resA.sentCount + resB.sentCount, 1);
    assert.equal(resA.skippedCount + resB.skippedCount, 1);

    // Simulate interrupted/stale in_progress lock (> 5 minutes old) -> reclaimed & delivered
    logs[0].status = "in_progress";
    logs[0].deliveredEndpoints = [];
    logs[0].lockedAt = new Date(now.getTime() - 10 * 60 * 1000);

    const reclaimedRes = await dispatchDueReminders({
      now,
      pushClient: mockPushClient,
      retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
      skipVapidConfig: true,
    });
    assert.equal(reclaimedRes.sentCount, 1);
    assert.equal(sendCount, 2);
  } finally {
    User.find = origUserFind;
    Routine.find = origRoutineFind;
    PushSubscription.find = origSubFind;
    PushDeliveryLog.findOne = origLogFindOne;
    PushDeliveryLog.create = origLogCreate;
    PushDeliveryLog.findOneAndUpdate = origLogUpsert;
  }
});

// Helper for realistic in-memory PushDeliveryLog queries supporting lockToken & $addToSet
const attachLogMock = (logs) => {
  const origFindOne = PushDeliveryLog.findOne;
  const origCreate = PushDeliveryLog.create;
  const origFindOneAndUpdate = PushDeliveryLog.findOneAndUpdate;

  const matchesFilter = (doc, filter) => {
    if (String(doc.user) !== String(filter.user)) return false;
    if (doc.date !== filter.date) return false;
    if (doc.reminderTime !== filter.reminderTime) return false;
    if (filter.status !== undefined && doc.status !== filter.status) return false;
    if (filter.lockToken !== undefined && doc.lockToken !== filter.lockToken) return false;
    if (filter.$or) {
      const canReclaim =
        doc.status === "failed" ||
        doc.status === "partial" ||
        (doc.status === "in_progress" && doc.lockedAt < filter.$or[1].lockedAt.$lt);
      if (!canReclaim) return false;
    }
    return true;
  };

  PushDeliveryLog.findOne = async (filter) =>
    logs.find((doc) => matchesFilter(doc, filter)) || null;

  PushDeliveryLog.create = async (doc) => {
    const exists = logs.find(
      (l) =>
        String(l.user) === String(doc.user) &&
        l.date === doc.date &&
        l.reminderTime === doc.reminderTime
    );
    if (exists) {
      const dup = new Error("Duplicate key");
      dup.code = 11000;
      throw dup;
    }
    const copy = { ...doc, deliveredEndpoints: [...(doc.deliveredEndpoints || [])] };
    logs.push(copy);
    return copy;
  };

  PushDeliveryLog.findOneAndUpdate = async (filter, update) => {
    const existing = logs.find((doc) => matchesFilter(doc, filter));
    if (!existing) return null;
    if (update.$set) Object.assign(existing, update.$set);
    if (update.$addToSet?.deliveredEndpoints) {
      if (!existing.deliveredEndpoints.includes(update.$addToSet.deliveredEndpoints)) {
        existing.deliveredEndpoints.push(update.$addToSet.deliveredEndpoints);
      }
    }
    if (update.$inc?.attempts) {
      existing.attempts = (existing.attempts || 0) + update.$inc.attempts;
    }
    return existing;
  };

  return () => {
    PushDeliveryLog.findOne = origFindOne;
    PushDeliveryLog.create = origCreate;
    PushDeliveryLog.findOneAndUpdate = origFindOneAndUpdate;
  };
};

test("Phase 6.2: Stale worker loses lockToken ownership, aborts remaining devices, and cannot overwrite newer worker", async () => {
  const userId = new mongoose.Types.ObjectId();
  const logs = [];
  const subs = [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/dev1",
      keys: { p256dh: "k1", auth: "a1" },
      active: true,
    },
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/dev2",
      keys: { p256dh: "k2", auth: "a2" },
      active: true,
    },
  ];

  const origUserFind = User.find;
  const origRoutineFind = Routine.find;
  const origSubFind = PushSubscription.find;
  const restoreLogs = attachLogMock(logs);

  User.find = () => ({
    select: async () => [
      {
        _id: userId,
        name: "Lock Owner User",
        notificationPreferences: { enabled: true, reminderTime: "09:00", timezone: "UTC" },
      },
    ],
  });
  Routine.find = async () => [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      frequency: "daily",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [{ title: "Stretch", completedDates: [] }],
    },
  ];
  PushSubscription.find = async () => [...subs];

  const workerADeliveries = [];
  const workerBDeliveries = [];
  let workerBTriggered = false;

  const t0 = new Date("2026-12-08T09:05:00.000Z");
  const tLater = new Date("2026-12-08T09:12:00.000Z"); // > 5 min stale

  const slowClientA = {
    sendNotification: async (sub) => {
      workerADeliveries.push(sub.endpoint);
      // While Worker A is slow sending dev1, Worker B reclaims the stale lock
      if (!workerBTriggered) {
        workerBTriggered = true;
        await dispatchDueReminders({
          now: tLater,
          staleLockMs: 5 * 60 * 1000,
          pushClient: {
            sendNotification: async (s) => {
              workerBDeliveries.push(s.endpoint);
            },
          },
          retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
          skipVapidConfig: true,
        });
      }
    },
  };

  try {
    const resA = await dispatchDueReminders({
      now: t0,
      staleLockMs: 5 * 60 * 1000,
      pushClient: slowClientA,
      retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
      skipVapidConfig: true,
    });

    // Worker A aborted after dev1 because lockToken was reclaimed by Worker B
    assert.equal(resA.lockLostCount, 1);
    assert.deepEqual(workerADeliveries, ["https://push.example/dev1"]);
    assert.deepEqual(workerBDeliveries, [
      "https://push.example/dev1",
      "https://push.example/dev2",
    ]);
    // Final state remains Worker B's "sent" (Worker A could not overwrite it)
    assert.equal(logs[0].status, "sent");
    assert.equal(logs[0].lockToken, null);
  } finally {
    User.find = origUserFind;
    Routine.find = origRoutineFind;
    PushSubscription.find = origSubFind;
    restoreLogs();
  }
});

test("Phase 6.2: Crash after Device 1 preserves deliveredEndpoints; completed 'sent' cannot be reclaimed; missed >2h window skipped", async () => {
  const userId = new mongoose.Types.ObjectId();
  const logs = [];
  const subs = [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/dev1",
      keys: { p256dh: "k1", auth: "a1" },
      active: true,
    },
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      endpoint: "https://push.example/dev2",
      keys: { p256dh: "k2", auth: "a2" },
      active: true,
    },
  ];

  const origUserFind = User.find;
  const origRoutineFind = Routine.find;
  const origSubFind = PushSubscription.find;
  const restoreLogs = attachLogMock(logs);

  User.find = () => ({
    select: async () => [
      {
        _id: userId,
        name: "Crash User",
        notificationPreferences: { enabled: true, reminderTime: "09:00", timezone: "UTC" },
      },
    ],
  });
  Routine.find = async () => [
    {
      _id: new mongoose.Types.ObjectId(),
      user: userId,
      frequency: "daily",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      tasks: [{ title: "Journal", completedDates: [] }],
    },
  ];
  PushSubscription.find = async () => [...subs];

  const sentTo = [];
  const baseFindOne = PushDeliveryLog.findOne;
  let ownershipChecks = 0;
  PushDeliveryLog.findOne = async (filter) => {
    if (filter.lockToken) {
      ownershipChecks++;
      if (ownershipChecks === 2) {
        throw new Error("Simulated worker crash");
      }
    }
    return baseFindOne(filter);
  };

  try {
    const t0 = new Date("2026-12-08T09:05:00.000Z");

    // 1. Worker sends dev1 (persisted in deliveredEndpoints), then crashes before dev2
    await assert.rejects(
      () =>
        dispatchDueReminders({
          now: t0,
          pushClient: {
            sendNotification: async (sub) => {
              sentTo.push(sub.endpoint);
            },
          },
          retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
          skipVapidConfig: true,
        }),
      /Simulated worker crash/
    );
    PushDeliveryLog.findOne = baseFindOne;
    assert.equal(logs[0].status, "in_progress");
    assert.deepEqual(logs[0].deliveredEndpoints, ["https://push.example/dev1"]);

    // 2. Recovery worker after 6 minutes reclaims stale lock, skips dev1, delivers only dev2
    const tRecovery = new Date("2026-12-08T09:11:00.000Z");
    const recRes = await dispatchDueReminders({
      now: tRecovery,
      staleLockMs: 5 * 60 * 1000,
      pushClient: {
        sendNotification: async (sub) => {
          sentTo.push(sub.endpoint);
        },
      },
      retryOptions: { maxAttempts: 1, baseDelayMs: 0 },
      skipVapidConfig: true,
    });
    assert.equal(recRes.sentCount, 1);
    assert.equal(logs[0].status, "sent");
    assert.deepEqual(sentTo, [
      "https://push.example/dev1",
      "https://push.example/dev2",
    ]);

    // 3. Subsequent cron tick in same window cannot reclaim "sent"
    const repeatRes = await dispatchDueReminders({
      now: new Date("2026-12-08T09:30:00.000Z"),
      pushClient: { sendNotification: async () => {} },
      skipVapidConfig: true,
    });
    assert.equal(repeatRes.skippedCount, 1);
    assert.equal(repeatRes.sentCount, 0);

    // 4. Missed > 2h window (11:30 for 09:00 reminder) is skipped
    const lateRes = await dispatchDueReminders({
      now: new Date("2026-12-09T11:30:00.000Z"),
      windowMinutes: 120,
      pushClient: { sendNotification: async () => {} },
      skipVapidConfig: true,
    });
    assert.equal(lateRes.skippedCount, 1);
    assert.equal(lateRes.sentCount, 0);
  } finally {
    User.find = origUserFind;
    Routine.find = origRoutineFind;
    PushSubscription.find = origSubFind;
    restoreLogs();
  }
});
