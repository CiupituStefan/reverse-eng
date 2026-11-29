import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";

/**
 * E2E specs.
 *
 * Real stack (default): start backend + dashboard yourself, then
 *   E2E_BASE_URL=http://localhost:3000 E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… npm run test:e2e
 *
 * Mock stack (E2E_MOCK=1): Playwright starts tests/mock-backend (a fake API, NOT the
 * real backend) on :4100 and a dashboard build (.next-e2e) on :3100.
 */
const MOCK = process.env.E2E_MOCK === "1";
const baseURL = process.env.E2E_BASE_URL ?? (MOCK ? "http://localhost:3100" : "http://localhost:3000");

const chromePath =
  process.env.CHROME_PATH ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => existsSync(p));

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    locale: "ro-RO",
    timezoneId: "Europe/Bucharest",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: chromePath ? { executablePath: chromePath } : {},
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      dependencies: ["setup"],
      use: {
        ...devices["Desktop Chrome"],
        storageState: "tests/e2e/.auth/admin.json",
      },
    },
  ],
  webServer: MOCK
    ? [
        {
          command: "MOCK_PORT=4100 node tests/mock-backend/server.mjs",
          url: "http://localhost:4100/api/v1/health",
          reuseExistingServer: true,
          timeout: 20_000,
        },
        {
          command:
            "NEXT_DIST_DIR=.next-e2e BACKEND_URL=http://localhost:4100 npx next build && NEXT_DIST_DIR=.next-e2e npx next start -p 3100",
          url: "http://localhost:3100/login",
          reuseExistingServer: true,
          timeout: 240_000,
          env: { NEXT_TELEMETRY_DISABLED: "1" },
        },
      ]
    : undefined,
});
