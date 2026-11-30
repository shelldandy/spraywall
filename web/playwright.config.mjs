import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:4178";

export default defineConfig({
  testDir: "./tests",
  testMatch: "screenshots.spec.mjs",
  outputDir: "./test-results",
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
    colorScheme: "dark",
    reducedMotion: "reduce",
    viewport: { width: 1600, height: 1100 },
  },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 4178 --strictPort",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
