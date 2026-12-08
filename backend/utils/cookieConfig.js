const AUTH_COOKIE_NAME = "routineos_token";
const CSRF_COOKIE_NAME = "routineos_csrf";

const isProduction = () => process.env.NODE_ENV === "production";

/**
 * Resolves SameSite policy:
 * - Supports explicit COOKIE_SAME_SITE ("lax" | "strict" | "none").
 * - When SAME_SITE_PROXY=true in production (e.g. Vercel Rewrites), defaults to "lax".
 * - Otherwise defaults to "none" in cross-site production and "lax" in development.
 */
const resolveSameSitePolicy = () => {
  const explicit = (process.env.COOKIE_SAME_SITE || "").trim().toLowerCase();
  if (explicit === "lax" || explicit === "strict" || explicit === "none") {
    if (explicit === "none" && !isProduction()) {
      return "lax"; // SameSite=None requires Secure HTTPS in modern browsers
    }
    return explicit;
  }

  if (isProduction()) {
    return process.env.SAME_SITE_PROXY === "true" ? "lax" : "none";
  }

  return "lax";
};

/**
 * Returns explicit allowed origins. Never returns wildcard "*" because
 * credentialed cookie requests require explicit origin matching.
 */
const getAllowedOrigins = () => {
  const raw = process.env.CLIENT_URL;
  if (raw && raw.trim() && raw.trim() !== "*") {
    return raw
      .split(",")
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter((origin) => origin && origin !== "*");
  }

  if (isProduction()) {
    return [];
  }

  return ["http://localhost:5173", "http://127.0.0.1:5173"];
};

const getAuthCookieOptions = () => {
  const prod = isProduction();
  return {
    httpOnly: true,
    secure: prod,
    sameSite: resolveSameSitePolicy(),
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days (matches JWT expiry)
    path: "/",
  };
};

const getAuthClearCookieOptions = () => {
  const prod = isProduction();
  return {
    httpOnly: true,
    secure: prod,
    sameSite: resolveSameSitePolicy(),
    path: "/",
  };
};

const getCsrfCookieOptions = () => {
  const prod = isProduction();
  return {
    httpOnly: false,
    secure: prod,
    sameSite: resolveSameSitePolicy(),
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  };
};

const getCsrfClearCookieOptions = () => {
  const prod = isProduction();
  return {
    httpOnly: false,
    secure: prod,
    sameSite: resolveSameSitePolicy(),
    path: "/",
  };
};

module.exports = {
  AUTH_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  resolveSameSitePolicy,
  getAllowedOrigins,
  getAuthCookieOptions,
  getAuthClearCookieOptions,
  getCsrfCookieOptions,
  getCsrfClearCookieOptions,
};
