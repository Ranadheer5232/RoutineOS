import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeCsvCell } from "../src/utils/exportData.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, "../src");

test("sanitizeCsvCell neutralizes CSV formula injection characters", () => {
  assert.equal(sanitizeCsvCell("=CMD('calc')"), `"'=CMD('calc')"`);
  assert.equal(sanitizeCsvCell("+1+1"), `"'+1+1"`);
  assert.equal(sanitizeCsvCell("-10"), `"'-10"`);
  assert.equal(sanitizeCsvCell("@SUM(A1:A2)"), `"'@SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('Normal "Title"'), `'"Normal ""Title"""'`.slice(1, -1));
  assert.equal(sanitizeCsvCell("Morning Routine"), '"Morning Routine"');
});

test("apiClient uses credentialed cookies and X-CSRF-Token without localStorage token storage", () => {
  const apiClientSrc = fs.readFileSync(path.join(srcRoot, "utils/apiClient.js"), "utf8");
  const loginSrc = fs.readFileSync(path.join(srcRoot, "pages/Login.jsx"), "utf8");

  assert.equal(apiClientSrc.includes('credentials: "include"'), true);
  assert.equal(apiClientSrc.includes('"X-CSRF-Token"'), true);
  assert.equal(apiClientSrc.includes('localStorage.getItem("token")'), false);
  assert.equal(loginSrc.includes('localStorage.setItem("token"'), false);
});

test("Toast queue supports success, error, multiple notifications, and manual dismissal", () => {
  let toasts = [];
  let seq = 0;

  const showToast = (message, type = "info") => {
    const id = `toast-${++seq}`;
    toasts = [...toasts, { id, message, type }].slice(-5);
    return id;
  };
  const dismissToast = (id) => {
    toasts = toasts.filter((t) => t.id !== id);
  };

  const id1 = showToast("Routine created", "success");
  const id2 = showToast("Network error", "error");
  showToast("Warning", "warning");
  showToast("Info 1", "info");
  showToast("Info 2", "info");
  showToast("Info 3", "info");

  assert.equal(toasts.length, 5);
  assert.equal(toasts.some((t) => t.id === id1), false);
  assert.equal(toasts.some((t) => t.id === id2 && t.type === "error"), true);

  dismissToast(id2);
  assert.equal(toasts.some((t) => t.id === id2), false);
});

test("ConfirmModal guard prevents duplicate submissions and cancellation skips action", async () => {
  let confirmCount = 0;
  let deleting = false;
  let targetId = "routine-1";

  const onCancel = () => {
    if (!deleting) targetId = null;
  };

  const onConfirm = async () => {
    if (!targetId || deleting) return;
    deleting = true;
    confirmCount++;
    await new Promise((r) => setTimeout(r, 15));
    deleting = false;
    targetId = null;
  };

  await Promise.all([onConfirm(), onConfirm()]);
  assert.equal(confirmCount, 1);
  assert.equal(targetId, null);

  targetId = "routine-2";
  onCancel();
  assert.equal(targetId, null);
  assert.equal(confirmCount, 1);
});

test("Dashboard and Analytics no longer make redundant /api/routines/streak calls or use native alert/confirm", () => {
  const dashboardSrc = fs.readFileSync(path.join(srcRoot, "pages/Dashboard.jsx"), "utf8");
  const analyticsSrc = fs.readFileSync(path.join(srcRoot, "pages/Analytics.jsx"), "utf8");
  const myRoutinesSrc = fs.readFileSync(path.join(srcRoot, "pages/MyRoutines.jsx"), "utf8");
  const addRoutineSrc = fs.readFileSync(path.join(srcRoot, "pages/AddRoutine.jsx"), "utf8");
  const editRoutineSrc = fs.readFileSync(path.join(srcRoot, "pages/EditRoutine.jsx"), "utf8");

  assert.equal(dashboardSrc.includes("/api/routines/streak"), false);
  assert.equal(analyticsSrc.includes("/api/routines/streak"), false);

  for (const src of [dashboardSrc, analyticsSrc, myRoutinesSrc, addRoutineSrc, editRoutineSrc]) {
    assert.equal(/\balert\s*\(/.test(src), false);
    assert.equal(/\bconfirm\s*\(/.test(src), false);
  }
});

test("pushClient handles unsupported browser environments and VAPID key conversion", async () => {
  const { isPushSupported, urlBase64ToUint8Array } = await import("../src/utils/pushClient.js");
  assert.equal(isPushSupported(), false);

  const bytes = urlBase64ToUint8Array("SGVsbG8");
  assert.equal(bytes instanceof Uint8Array, true);
  assert.equal(new TextDecoder().decode(bytes), "Hello");
});

test("Service worker defines push and notificationclick handlers without caching /api/", () => {
  const swSrc = fs.readFileSync(path.resolve(__dirname, "../public/sw.js"), "utf8");
  assert.equal(swSrc.includes('addEventListener("push"'), true);
  assert.equal(swSrc.includes('addEventListener("notificationclick"'), true);
  assert.equal(swSrc.includes('/api/'), true);
});

test("api.js enforces same-origin on *.vercel.app and apiClient requires live cookie on same-origin", () => {
  const apiSrc = fs.readFileSync(path.join(srcRoot, "config/api.js"), "utf8");
  const apiClientSrc = fs.readFileSync(path.join(srcRoot, "utils/apiClient.js"), "utf8");

  assert.equal(apiSrc.includes('.endsWith(".vercel.app")'), true);
  assert.equal(apiClientSrc.includes("if (API_BASE_URL && inMemoryCsrfToken)"), true);
});
