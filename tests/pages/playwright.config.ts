import { defineConfig } from "@playwright/test";

const url = process.env.PAGES_URL;
export default defineConfig({
  testDir: ".",
  timeout: 90000,
  workers: 1,
  expect: { timeout: 15000 },
  use: {
    baseURL: url || "http://127.0.0.1:4177/",
    launchOptions: { executablePath: process.env.CHROME_BIN },
  },
  webServer: url
    ? undefined
    : {
        command:
          "pnpm exec vite preview apps/dashboard/demo --host 127.0.0.1 --port 4177 --strictPort",
        cwd: "../..",
        url: "http://127.0.0.1:4177/",
      },
});
