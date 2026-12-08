import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  reporter: "list",
  timeout: 30000,
  retries: 0,
  use: {
    baseURL: "http://localhost:5173",
    headless: true,
    trace: "on-first-retry",
  },
  webServer: process.env.PW_NO_WEBSERVER
    ? undefined
    : [
    {
      command: "node e2e/test-server.cjs",
      port: 5055,
      reuseExistingServer: false,
      timeout: 15000,
    },
    {
      command: "node node_modules/vite/bin/vite.js --port 5173",
      port: 5173,
      reuseExistingServer: false,
      timeout: 20000,
      env: {
        VITE_API_URL: "http://localhost:5055",
      },
    },
  ],
});
