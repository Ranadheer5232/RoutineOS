const crypto = require("crypto");
const { CSRF_COOKIE_NAME, getAllowedOrigins } = require("../utils/cookieConfig");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const extractOrigin = (value) => {
  if (!value || typeof value !== "string") return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

const timingSafeMatch = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

/**
 * Double-Submit Cookie + Origin/Referer CSRF protection middleware.
 * - Safe methods (GET, HEAD, OPTIONS) bypass mutation checks.
 * - State-changing methods (POST, PUT, PATCH, DELETE) must:
 *   1. Originate from an allowed origin (if Origin or Referer header is present).
 *   2. Include an X-CSRF-Token header matching the routineos_csrf cookie.
 */
const csrfProtection = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  // Machine-to-machine scheduler endpoint authenticates via X-Scheduler-Secret, not browser cookies
  if (req.method === "POST" && req.path === "/api/notifications/dispatch") {
    return next();
  }

  const allowedOrigins = getAllowedOrigins();
  const requestOrigin =
    extractOrigin(req.headers.origin) || extractOrigin(req.headers.referer);

  if (requestOrigin && !allowedOrigins.includes(requestOrigin)) {
    return res.status(403).json({
      message: "Forbidden: untrusted request origin",
    });
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.get("X-CSRF-Token");

  if (!timingSafeMatch(cookieToken, headerToken)) {
    return res.status(403).json({
      message: "Invalid or missing CSRF token",
    });
  }

  return next();
};

module.exports = csrfProtection;
