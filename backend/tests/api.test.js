const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-key-for-unit-tests";
process.env.CLIENT_URL = "http://localhost:5173";

const User = require("../models/User");
const Routine = require("../models/Routine");
const { resolveSameSitePolicy } = require("../utils/cookieConfig");
const app = require("../server");

let server;
let baseUrl;

const testUserId = new mongoose.Types.ObjectId();
const testRoutineId = new mongoose.Types.ObjectId();
const testTaskId = new mongoose.Types.ObjectId();

const makeMockRoutine = () => {
  const doc = {
    _id: testRoutineId,
    user: testUserId,
    title: "Morning Fitness",
    description: "Stay active",
    category: "fitness",
    frequency: "daily",
    weekdays: [],
    monthDates: [],
    specificDates: [],
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    tasks: [
      {
        _id: testTaskId,
        title: "Pushups",
        completedDates: ["2026-12-07"],
      },
    ],
    save: async () => doc,
  };
  doc.tasks.id = (id) => doc.tasks.find((t) => String(t._id) === String(id)) || null;
  return doc;
};

const extractCookies = (res) => {
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const map = {};
  for (const raw of setCookies) {
    const [pair] = raw.split(";");
    const eqIdx = pair.indexOf("=");
    if (eqIdx > 0) {
      map[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
    }
  }
  return { map, rawList: setCookies };
};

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

test("Security headers (helmet) and CORS with credentials are enforced", async () => {
  const res = await fetch(`${baseUrl}/`, {
    headers: { Origin: "https://evil.example.com" },
  });
  assert.equal(res.status, 403);

  const okRes = await fetch(`${baseUrl}/`, {
    headers: { Origin: "http://localhost:5173" },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("access-control-allow-origin"), "http://localhost:5173");
  assert.equal(okRes.headers.get("access-control-allow-credentials"), "true");
  assert.ok(okRes.headers.get("x-content-type-options"));
});

test("Unauthorized requests to protected endpoints return 401", async () => {
  const res = await fetch(`${baseUrl}/api/routines`);
  assert.equal(res.status, 401);

  const badCookieRes = await fetch(`${baseUrl}/api/routines`, {
    headers: { Cookie: "routineos_token=invalid.token.here" },
  });
  assert.equal(badCookieRes.status, 401);
});

test("CSRF protection blocks missing/mismatched tokens and untrusted origins", async () => {
  const csrfRes = await fetch(`${baseUrl}/api/auth/csrf-token`);
  assert.equal(csrfRes.status, 200);
  const { csrfToken } = await csrfRes.json();
  assert.ok(csrfToken);

  // Missing CSRF header & cookie
  const noCsrf = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Test", email: "bad", password: "123" }),
  });
  assert.equal(noCsrf.status, 403);

  // Untrusted origin even with CSRF token
  const badOrigin = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://evil.example.com",
      Cookie: `routineos_csrf=${csrfToken}`,
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({ name: "Test", email: "a@b.com", password: "password123" }),
  });
  assert.equal(badOrigin.status, 403);

  // Valid CSRF + trusted origin reaches controller validation (400 for invalid email)
  const validCsrf = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:5173",
      Cookie: `routineos_csrf=${csrfToken}`,
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({ name: "Test", email: "not-an-email", password: "123" }),
  });
  assert.equal(validCsrf.status, 400);
});

test("Login sets HttpOnly cookie (no token in body) and logout clears cookies", async () => {
  const csrfRes = await fetch(`${baseUrl}/api/auth/csrf-token`);
  const { csrfToken } = await csrfRes.json();

  const hashedPassword = await bcrypt.hash("secret123", 10);
  const origFindOne = User.findOne;
  User.findOne = async ({ email }) =>
    email === "alice@example.com"
      ? { _id: testUserId, name: "Alice", email: "alice@example.com", password: hashedPassword }
      : null;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: `routineos_csrf=${csrfToken}`,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ email: "Alice@Example.com", password: "secret123" }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.equal(loginData.token, undefined);
    assert.equal(loginData.user.password, undefined);
    assert.ok(loginData.csrfToken);

    const { map, rawList } = extractCookies(loginRes);
    assert.ok(map.routineos_token);
    const authCookieHeader = rawList.find((c) => c.startsWith("routineos_token="));
    assert.ok(authCookieHeader.includes("HttpOnly"));

    // Logout clears cookies
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
        Cookie: `routineos_token=${map.routineos_token}; routineos_csrf=${loginData.csrfToken}`,
        "X-CSRF-Token": loginData.csrfToken,
      },
    });
    assert.equal(logoutRes.status, 200);
    const logoutCookies = extractCookies(logoutRes).rawList.join(";");
    assert.ok(logoutCookies.includes("routineos_token=;"));
  } finally {
    User.findOne = origFindOne;
  }
});

test("Routine endpoints authenticate via cookie + CSRF: category, ObjectId, toggle, edit, delete, achievements", async () => {
  const token = jwt.sign({ userId: testUserId }, process.env.JWT_SECRET, { expiresIn: "1h" });
  const csrfToken = "a".repeat(64);
  const cookieHeader = `routineos_token=${token}; routineos_csrf=${csrfToken}`;
  const mockRoutine = makeMockRoutine();

  const origFindById = User.findById;
  const origRoutineFind = Routine.find;
  const origRoutineFindOne = Routine.findOne;
  const origRoutineCreate = Routine.create;
  const origRoutineFindOneAndDelete = Routine.findOneAndDelete;

  User.findById = () => ({
    select: async () => ({ _id: testUserId, name: "Alice", email: "alice@example.com" }),
  });
  Routine.find = () => {
    const arr = [mockRoutine];
    arr.sort = () => Promise.resolve(arr);
    return arr;
  };
  Routine.findOne = async ({ _id }) =>
    String(_id) === String(testRoutineId) ? mockRoutine : null;
  Routine.create = async (payload) => ({ _id: testRoutineId, ...payload });
  Routine.findOneAndDelete = async ({ _id }) =>
    String(_id) === String(testRoutineId) ? mockRoutine : null;

  try {
    // 1. Invalid ObjectId returns 400
    const badIdRes = await fetch(`${baseUrl}/api/routines/not-an-object-id`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(badIdRes.status, 400);

    // 2. getMyRoutines returns category field
    const listRes = await fetch(`${baseUrl}/api/routines?today=2026-12-08&tzOffset=0`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.routines[0].category, "fitness");
    assert.equal(listData.currentStreak, 1);

    // 3. POST without CSRF fails with 403
    const noCsrfCreate = await fetch(`${baseUrl}/api/routines`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
      },
      body: JSON.stringify({ title: "No CSRF", frequency: "daily" }),
    });
    assert.equal(noCsrfCreate.status, 403);

    // 4. Create routine with valid CSRF
    const createRes = await fetch(`${baseUrl}/api/routines`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        title: "Evening Study",
        category: "learning",
        frequency: "daily",
        tasks: [{ title: "Read 20 pages" }],
      }),
    });
    assert.equal(createRes.status, 201);

    // 5. Toggle task completion
    const toggleRes = await fetch(
      `${baseUrl}/api/routines/${testRoutineId}/tasks/${testTaskId}/toggle`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ date: "2026-12-08" }),
      }
    );
    assert.equal(toggleRes.status, 200);
    const toggleData = await toggleRes.json();
    assert.equal(toggleData.completed, true);

    // 6. Update routine
    const updateRes = await fetch(`${baseUrl}/api/routines/${testRoutineId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        title: "Morning Fitness Updated",
        category: "fitness",
        frequency: "daily",
        tasks: [
          {
            _id: String(testTaskId),
            title: "Pushups",
            completedDates: ["2026-12-07", "2026-12-08"],
          },
        ],
      }),
    });
    assert.equal(updateRes.status, 200);

    // 7. Achievements reflect unified streak & perfect day
    const achRes = await fetch(`${baseUrl}/api/achievements?today=2026-12-08&tzOffset=0`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(achRes.status, 200);
    const achData = await achRes.json();
    assert.equal(achData.stats.currentStreak, 2);

    // 8. Delete routine
    const delRes = await fetch(`${baseUrl}/api/routines/${testRoutineId}`, {
      method: "DELETE",
      headers: {
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
    });
    assert.equal(delRes.status, 200);
  } finally {
    User.findById = origFindById;
    Routine.find = origRoutineFind;
    Routine.findOne = origRoutineFindOne;
    Routine.create = origRoutineCreate;
    Routine.findOneAndDelete = origRoutineFindOneAndDelete;
  }
});

test("Cookie SameSite policy adapts to dev, cross-site prod, and same-site proxy modes", () => {
  const origEnv = process.env.NODE_ENV;
  const origProxy = process.env.SAME_SITE_PROXY;
  const origSameSite = process.env.COOKIE_SAME_SITE;

  try {
    process.env.COOKIE_SAME_SITE = "";
    process.env.NODE_ENV = "development";
    assert.equal(resolveSameSitePolicy(), "lax");

    process.env.NODE_ENV = "production";
    process.env.SAME_SITE_PROXY = "false";
    assert.equal(resolveSameSitePolicy(), "none");

    process.env.SAME_SITE_PROXY = "true";
    assert.equal(resolveSameSitePolicy(), "lax");

    process.env.COOKIE_SAME_SITE = "strict";
    assert.equal(resolveSameSitePolicy(), "strict");
  } finally {
    process.env.NODE_ENV = origEnv;
    process.env.SAME_SITE_PROXY = origProxy;
    process.env.COOKIE_SAME_SITE = origSameSite;
  }
});

test("Profile & password change endpoints enforce auth, current password check, and invalidate older tokens", async () => {
  const unauthProfile = await fetch(`${baseUrl}/api/auth/profile`);
  assert.equal(unauthProfile.status, 401);

  const hashedPassword = await bcrypt.hash("oldpass123", 10);
  const mockUser = {
    _id: testUserId,
    name: "Alice",
    email: "alice@example.com",
    password: hashedPassword,
    passwordChangedAt: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    save: async () => mockUser,
  };

  const origFindById = User.findById;
  User.findById = () => {
    const p = Promise.resolve(mockUser);
    p.select = async () => ({
      _id: mockUser._id,
      name: mockUser.name,
      email: mockUser.email,
      passwordChangedAt: mockUser.passwordChangedAt,
      createdAt: mockUser.createdAt,
    });
    return p;
  };

  const oldToken = jwt.sign(
    { userId: testUserId, iat: Math.floor(Date.now() / 1000) - 60 },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
  const csrfToken = "b".repeat(64);
  const cookieHeader = `routineos_token=${oldToken}; routineos_csrf=${csrfToken}`;

  try {
    // 1. Authenticated profile returns user without password
    const profileRes = await fetch(`${baseUrl}/api/auth/profile`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(profileRes.status, 200);
    const profileData = await profileRes.json();
    assert.equal(profileData.user.email, "alice@example.com");
    assert.equal(profileData.user.password, undefined);

    // 2. Invalid new password (< 6 chars) returns 400
    const shortRes = await fetch(`${baseUrl}/api/auth/password`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ currentPassword: "oldpass123", newPassword: "123" }),
    });
    assert.equal(shortRes.status, 400);

    // 3. Wrong current password returns 401
    const wrongRes = await fetch(`${baseUrl}/api/auth/password`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ currentPassword: "wrongpass", newPassword: "newpass123" }),
    });
    assert.equal(wrongRes.status, 401);

    // 4. Valid password change succeeds and sets fresh cookie
    const okRes = await fetch(`${baseUrl}/api/auth/password`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ currentPassword: "oldpass123", newPassword: "newpass123" }),
    });
    assert.equal(okRes.status, 200);
    const { map } = extractCookies(okRes);
    assert.ok(map.routineos_token);

    // 5. Older token issued before passwordChangedAt is now rejected with 401
    const staleRes = await fetch(`${baseUrl}/api/auth/profile`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(staleRes.status, 401);

    // 6. Fresh token issued on password change works
    const freshRes = await fetch(`${baseUrl}/api/auth/profile`, {
      headers: { Cookie: `routineos_token=${map.routineos_token}` },
    });
    assert.equal(freshRes.status, 200);
  } finally {
    User.findById = origFindById;
  }
});

test("Quick-task endpoints validate payloads, ObjectIds, ownership, and add/delete tasks", async () => {
  const token = jwt.sign({ userId: testUserId }, process.env.JWT_SECRET, { expiresIn: "1h" });
  const csrfToken = "c".repeat(64);
  const cookieHeader = `routineos_token=${token}; routineos_csrf=${csrfToken}`;
  const mockRoutine = makeMockRoutine();
  mockRoutine.tasks.push = (t) => {
    const added = { _id: new mongoose.Types.ObjectId(), ...t, deleteOne: () => {} };
    Array.prototype.push.call(mockRoutine.tasks, added);
    return mockRoutine.tasks.length;
  };
  mockRoutine.tasks.forEach((t) => {
    t.deleteOne = () => {
      const idx = mockRoutine.tasks.indexOf(t);
      if (idx !== -1) mockRoutine.tasks.splice(idx, 1);
    };
  });

  const origFindById = User.findById;
  const origRoutineFindOne = Routine.findOne;

  User.findById = () => ({
    select: async () => ({ _id: testUserId, name: "Alice", email: "alice@example.com" }),
  });
  Routine.findOne = async ({ _id, user }) =>
    String(_id) === String(testRoutineId) && String(user) === String(testUserId)
      ? mockRoutine
      : null;

  try {
    // 1. Empty task title -> 400
    const emptyTaskRes = await fetch(`${baseUrl}/api/routines/${testRoutineId}/tasks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ title: "   " }),
    });
    assert.equal(emptyTaskRes.status, 400);

    // 2. Non-existent routine (or unauthorized user's routine) -> 404
    const missingRoutineId = new mongoose.Types.ObjectId();
    const notFoundRes = await fetch(`${baseUrl}/api/routines/${missingRoutineId}/tasks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ title: "Sneaky Task" }),
    });
    assert.equal(notFoundRes.status, 404);

    // 3. Add quick task -> 201
    const addRes = await fetch(`${baseUrl}/api/routines/${testRoutineId}/tasks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ title: "Stretching" }),
    });
    assert.equal(addRes.status, 201);
    const addData = await addRes.json();
    assert.equal(addData.task.title, "Stretching");

    // 4. Invalid task ObjectId -> 400
    const badTaskRes = await fetch(
      `${baseUrl}/api/routines/${testRoutineId}/tasks/bad-task-id`,
      {
        method: "DELETE",
        headers: {
          Origin: "http://localhost:5173",
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
        },
      }
    );
    assert.equal(badTaskRes.status, 400);

    // 5. Delete quick task -> 200
    const delTaskRes = await fetch(
      `${baseUrl}/api/routines/${testRoutineId}/tasks/${addData.task._id}`,
      {
        method: "DELETE",
        headers: {
          Origin: "http://localhost:5173",
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
        },
      }
    );
    assert.equal(delTaskRes.status, 200);
  } finally {
    User.findById = origFindById;
    Routine.findOne = origRoutineFindOne;
  }
});

test("Expired JWTs and cross-user routine/task access are rejected", async () => {
  const otherUserId = new mongoose.Types.ObjectId();
  const expiredToken = jwt.sign(
    { userId: otherUserId, exp: Math.floor(Date.now() / 1000) - 30 },
    process.env.JWT_SECRET
  );

  // 1. Expired JWT returns 401
  const expiredRes = await fetch(`${baseUrl}/api/routines`, {
    headers: { Cookie: `routineos_token=${expiredToken}` },
  });
  assert.equal(expiredRes.status, 401);

  // 2. Valid User B cannot read, update, toggle, or delete User A's routine
  const userBToken = jwt.sign({ userId: otherUserId }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });
  const csrfToken = "d".repeat(64);
  const userBCookie = `routineos_token=${userBToken}; routineos_csrf=${csrfToken}`;
  const mockRoutine = makeMockRoutine(); // owned by testUserId

  const origFindById = User.findById;
  const origFindOne = Routine.findOne;
  const origFindOneAndDelete = Routine.findOneAndDelete;

  User.findById = () => ({
    select: async () => ({ _id: otherUserId, name: "Bob", email: "bob@example.com" }),
  });
  Routine.findOne = async ({ _id, user }) =>
    String(_id) === String(mockRoutine._id) && String(user) === String(mockRoutine.user)
      ? mockRoutine
      : null;
  Routine.findOneAndDelete = async ({ _id, user }) =>
    String(_id) === String(mockRoutine._id) && String(user) === String(mockRoutine.user)
      ? mockRoutine
      : null;

  try {
    const getRes = await fetch(`${baseUrl}/api/routines/${testRoutineId}`, {
      headers: { Cookie: userBCookie },
    });
    assert.equal(getRes.status, 404);

    const putRes = await fetch(`${baseUrl}/api/routines/${testRoutineId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: userBCookie,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ title: "Hijacked", frequency: "daily" }),
    });
    assert.equal(putRes.status, 404);

    const delRes = await fetch(`${baseUrl}/api/routines/${testRoutineId}`, {
      method: "DELETE",
      headers: {
        Origin: "http://localhost:5173",
        Cookie: userBCookie,
        "X-CSRF-Token": csrfToken,
      },
    });
    assert.equal(delRes.status, 404);

    const toggleRes = await fetch(
      `${baseUrl}/api/routines/${testRoutineId}/tasks/${testTaskId}/toggle`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          Cookie: userBCookie,
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ date: "2026-12-08" }),
      }
    );
    assert.equal(toggleRes.status, 404);

    const delTaskRes = await fetch(
      `${baseUrl}/api/routines/${testRoutineId}/tasks/${testTaskId}`,
      {
        method: "DELETE",
        headers: {
          Origin: "http://localhost:5173",
          Cookie: userBCookie,
          "X-CSRF-Token": csrfToken,
        },
      }
    );
    assert.equal(delTaskRes.status, 404);
  } finally {
    User.findById = origFindById;
    Routine.findOne = origFindOne;
    Routine.findOneAndDelete = origFindOneAndDelete;
  }
});

test("Production Vercel proxy CSRF registration flow succeeds with Cache-Control: no-store and SAME_SITE_PROXY=true", async () => {
  const origEnv = process.env.NODE_ENV;
  const origClientUrl = process.env.CLIENT_URL;
  const origProxy = process.env.SAME_SITE_PROXY;

  process.env.NODE_ENV = "production";
  process.env.CLIENT_URL = "https://my-routineos-os.vercel.app";
  process.env.SAME_SITE_PROXY = "true";

  const origFindOne = User.findOne;
  const origCreate = User.create;
  User.findOne = async () => null;
  User.create = async ({ name, email }) => ({
    _id: new mongoose.Types.ObjectId(),
    name,
    email,
  });

  try {
    // 1. Fetch CSRF token as proxied from Vercel
    const csrfRes = await fetch(`${baseUrl}/api/auth/csrf-token`, {
      headers: { Origin: "https://my-routineos-os.vercel.app" },
    });
    assert.equal(csrfRes.status, 200);
    assert.equal(csrfRes.headers.get("cache-control"), "no-store");

    const { csrfToken } = await csrfRes.json();
    const { map, rawList } = extractCookies(csrfRes);
    assert.equal(map.routineos_csrf, csrfToken);
    const csrfCookieHeader = rawList.find((c) => c.startsWith("routineos_csrf="));
    assert.ok(csrfCookieHeader.includes("Secure"));
    assert.ok(csrfCookieHeader.includes("SameSite=Lax"));

    // 2. Register with matching CSRF cookie + X-CSRF-Token header and production Origin
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://my-routineos-os.vercel.app",
        Cookie: `routineos_csrf=${csrfToken}`,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        name: "Prod User",
        email: "prod@example.com",
        password: "password123",
      }),
    });
    assert.equal(regRes.status, 201);
  } finally {
    User.findOne = origFindOne;
    User.create = origCreate;
    process.env.NODE_ENV = origEnv;
    process.env.CLIENT_URL = origClientUrl;
    process.env.SAME_SITE_PROXY = origProxy;
  }
});
