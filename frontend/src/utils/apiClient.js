import { API_BASE_URL } from "../config/api";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

let inMemoryCsrfToken = null;

export const setCsrfToken = (token) => {
  inMemoryCsrfToken = token || null;
};

export const clearSession = () => {
  inMemoryCsrfToken = null;
  // Clean up any legacy Phase 1/2 localStorage keys if present
  localStorage.removeItem("token");
  localStorage.removeItem("user");
};

const readCsrfCookie = () => {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("routineos_csrf="));
  return match ? decodeURIComponent(match.split("=")[1]) : null;
};

export const ensureCsrfToken = async () => {
  const fromCookie = readCsrfCookie();
  if (fromCookie) {
    inMemoryCsrfToken = fromCookie;
    return inMemoryCsrfToken;
  }

  if (API_BASE_URL && inMemoryCsrfToken) return inMemoryCsrfToken;

  const res = await fetch(`${API_BASE_URL}/api/auth/csrf-token`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });

  if (res.ok) {
    const data = await res.json();
    inMemoryCsrfToken = readCsrfCookie() || data.csrfToken || null;
  }

  return inMemoryCsrfToken;
};

export const getLocalDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const getLocalTodayParams = () => {
  const today = getLocalDateString(new Date());
  const tzOffset = new Date().getTimezoneOffset();
  return `today=${encodeURIComponent(today)}&tzOffset=${encodeURIComponent(tzOffset)}`;
};

export const apiFetch = async (path, options = {}) => {
  const method = (options.method || "GET").toUpperCase();
  const headers = {
    ...(options.headers || {}),
  };

  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  if (MUTATING_METHODS.has(method)) {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      headers["X-CSRF-Token"] = csrf;
    }
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    method,
    headers,
    credentials: "include",
  });

  if (response.status === 401 && !options.skipUnauthorizedEvent) {
    clearSession();
    window.dispatchEvent(new CustomEvent("routineos:unauthorized"));
  }

  return response;
};
