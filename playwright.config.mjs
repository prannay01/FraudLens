import { defineConfig } from "@playwright/test";
const port = Number(process.env.TEST_PORT || 8076);
const baseURL = "http://127.0.0.1:" + port;
export default defineConfig({
  testDir: "./tests",
  timeout: 60000,
  workers: 1,
  use: { baseURL, launchOptions: { executablePath: process.env.CHROME_PATH } },
  webServer: process.env.TEST_SERVER_RUNNING ? undefined : {
    command:
      (process.env.TEST_PYTHON || "python") + " -m uvicorn api:app --port " + port,
    url: baseURL + "/api/metrics",
    timeout: 120000,
    env: { DB_PATH: "test-history.db", DATABASE_URL: process.env.TEST_DATABASE_URL || "" },
  },
});
