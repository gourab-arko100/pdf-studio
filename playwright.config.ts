import { defineConfig } from "@playwright/test";

const browserName = process.env.PDF_STUDIO_ENGINE === "firefox" ? "firefox" : process.env.PDF_STUDIO_ENGINE === "webkit" ? "webkit" : "chromium";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  use: {
    browserName,
    baseURL: "http://127.0.0.1:" + (process.env.PDF_STUDIO_TEST_PORT ?? "4173"),
    launchOptions: { executablePath: process.env.PDF_STUDIO_BROWSER || undefined },
    screenshot: "only-on-failure",
  },
  globalSetup: "./tests/e2e/setup.mjs",
});
