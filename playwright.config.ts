import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/clinicflow_e2e";

/**
 * E2E against a production build (`pnpm build` first) on an isolated database.
 * The web server command rebuilds the isolated E2E database first.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "off", screenshot: "only-on-failure", locale: "en-US", timezoneId: "Asia/Dubai" },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /mobile\.spec|auth\.setup/, dependencies: ["setup"] },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec/, dependencies: ["setup"] },
  ],
  webServer: {
    command: `npx tsx scripts/db.ts reset && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { DATABASE_URL, APP_MODE: "demo", DEMO_MODE: "true", NEXT_PUBLIC_APP_URL: `http://localhost:${PORT}`, CRON_SECRET: "e2e-cron-secret", INTERNAL_API_SECRET: "e2e-internal-secret", INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64") },
  },
});
