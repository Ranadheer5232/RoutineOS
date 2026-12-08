/**
 * Isolated E2E test server wrapping the real Express backend (server.js)
 * with an in-memory Mongoose model adapter so E2E tests never touch production data.
 */
const path = require("path");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "e2e-test-jwt-secret-key";
process.env.CLIENT_URL = "http://localhost:5173";

const backendDir = path.resolve(__dirname, "../../backend");
const mongoose = require(path.join(backendDir, "node_modules/mongoose"));
const User = require(path.join(backendDir, "models/User"));
const Routine = require(path.join(backendDir, "models/Routine"));
const PushSubscription = require(path.join(backendDir, "models/PushSubscription"));
const app = require(path.join(backendDir, "server"));

const users = [];
const routines = [];
const pushSubscriptions = [];

const makeDoc = (raw) => {
  const doc = {
    ...raw,
    tasks: (raw.tasks || []).map((t) => ({
      _id: t._id || new mongoose.Types.ObjectId(),
      title: t.title,
      completedDates: [...(t.completedDates || [])],
    })),
    save: async () => {
      const idx = routines.findIndex((r) => String(r._id) === String(doc._id));
      if (idx !== -1) {
        routines[idx] = makeDoc(doc);
      }
      return doc;
    },
  };
  doc.tasks.forEach((task) => {
    task.deleteOne = () => {
      const idx = doc.tasks.indexOf(task);
      if (idx !== -1) doc.tasks.splice(idx, 1);
    };
  });
  doc.tasks.push = (t) => {
    const newTask = {
      _id: t._id || new mongoose.Types.ObjectId(),
      title: t.title,
      completedDates: [...(t.completedDates || [])],
    };
    newTask.deleteOne = () => {
      const idx = doc.tasks.indexOf(newTask);
      if (idx !== -1) doc.tasks.splice(idx, 1);
    };
    return Array.prototype.push.call(doc.tasks, newTask);
  };
  doc.tasks.id = (id) => doc.tasks.find((t) => String(t._id) === String(id)) || null;
  return doc;
};

User.findOne = async ({ email }) =>
  users.find((u) => u.email === String(email).toLowerCase()) || null;

User.create = async ({ name, email, password }) => {
  const u = {
    _id: new mongoose.Types.ObjectId(),
    name,
    email: email.toLowerCase(),
    password,
    passwordChangedAt: null,
    notificationPreferences: {
      enabled: false,
      reminderTime: "09:00",
      timezone: "UTC",
    },
    createdAt: new Date(),
    save: async () => u,
  };
  users.push(u);
  return u;
};

User.findById = (id) => {
  const found = users.find((u) => String(u._id) === String(id)) || null;
  const promise = Promise.resolve(found);
  promise.select = async () => {
    if (!found) return null;
    return {
      _id: found._id,
      name: found.name,
      email: found.email,
      passwordChangedAt: found.passwordChangedAt,
      notificationPreferences: found.notificationPreferences,
      createdAt: found.createdAt,
    };
  };
  return promise;
};

PushSubscription.find = async ({ user }) =>
  pushSubscriptions.filter((s) => String(s.user) === String(user));

PushSubscription.findOneAndUpdate = async ({ user, endpoint }, update) => {
  const existing = pushSubscriptions.find(
    (s) => String(s.user) === String(user) && s.endpoint === endpoint
  );
  if (existing) {
    Object.assign(existing, update.$set);
    return existing;
  }
  const created = { _id: new mongoose.Types.ObjectId(), user, endpoint, ...update.$set };
  pushSubscriptions.push(created);
  return created;
};

PushSubscription.deleteOne = async ({ user, endpoint }) => {
  const idx = pushSubscriptions.findIndex(
    (s) => String(s.user) === String(user) && s.endpoint === endpoint
  );
  if (idx !== -1) pushSubscriptions.splice(idx, 1);
};

PushSubscription.deleteMany = async ({ user }) => {
  for (let i = pushSubscriptions.length - 1; i >= 0; i--) {
    if (String(pushSubscriptions[i].user) === String(user)) {
      pushSubscriptions.splice(i, 1);
    }
  }
};

Routine.find = ({ user }) => {
  const matched = routines.filter((r) => String(r.user) === String(user));
  const result = matched.map(makeDoc);
  result.sort = () =>
    Promise.resolve(
      [...result].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    );
  return result;
};

Routine.findOne = async ({ _id, user }) => {
  const found = routines.find(
    (r) => String(r._id) === String(_id) && String(r.user) === String(user)
  );
  return found ? makeDoc(found) : null;
};

Routine.create = async (payload) => {
  const doc = makeDoc({
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date(),
    ...payload,
  });
  routines.push(doc);
  return doc;
};

Routine.findOneAndDelete = async ({ _id, user }) => {
  const idx = routines.findIndex(
    (r) => String(r._id) === String(_id) && String(r.user) === String(user)
  );
  if (idx === -1) return null;
  const [removed] = routines.splice(idx, 1);
  return removed;
};

// Expose reset endpoint only in test-server for clean test isolation
app.post("/__test__/reset", (req, res) => {
  users.length = 0;
  routines.length = 0;
  res.json({ ok: true });
});

const server = app.listen(5055, "127.0.0.1", () => {
  console.log("E2E test server listening on http://127.0.0.1:5055");
});
process.on("SIGTERM", () => {
  server.closeAllConnections?.();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 200);
});
process.on("SIGINT", () => {
  server.closeAllConnections?.();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 200);
});
