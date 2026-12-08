const isVercelDeployment =
  typeof window !== "undefined" &&
  window.location.hostname.endsWith(".vercel.app");

const rawUrl = isVercelDeployment ? "" : (import.meta.env.VITE_API_URL ?? "");

export const API_BASE_URL = String(rawUrl).trim().replace(/\/+$/, "");
