import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 80000,
  expect: { timeout: 10000 },
  workers: 1,
  use: {
    actionTimeout: 12000,
    baseURL: process.env.BASE_URL || "http://localhost:5173",
    launchOptions: { executablePath: process.env.CHROME_BIN },
    trace: "retain-on-failure",
    viewport: { width: 1440, height: 960 },
  },
});
