import { defineConfig } from "@playwright/test";

// Cloud sessions ship Chromium and point us at it; elsewhere Playwright's own download is used.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "off",
    launchOptions: { executablePath },
    colorScheme: "dark", // Playwright's own default is light; theme.spec.js covers that one
  },
  webServer: {
    command: "cargo run --bin tetsu-local -- --port 4173",
    url: "http://127.0.0.1:4173/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [
    { name: "mobile", use: { viewport: { width: 380, height: 800 }, hasTouch: true } },
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
  ],
});
