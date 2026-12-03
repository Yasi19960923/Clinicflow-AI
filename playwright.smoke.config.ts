import { defineConfig, devices } from "@playwright/test";

/**
 * Non-destructive smoke tests for a deployed preview (or a local production build).
 * - No web server and no database access: the suite only speaks HTTP to SMOKE_BASE_URL.
 * - Read-only by default. SMOKE_DEMO=1 additionally creates ONE public demo sandbox (an isolated, synthetic,
 *   4-hour tenant that is cleaned up automatically) to check the signed-in experience — never seeded/real accounts.
 * The full E2E suite (playwright.config.ts) resets its own local database and must never target a deployment.
 */
const baseURL = process.env.SMOKE_BASE_URL;
if (!baseURL) throw new Error("Set SMOKE_BASE_URL (e.g. https://<preview>.vercel.app or http://localhost:3200).");
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET; // optional: Vercel Deployment Protection bypass

export default defineConfig({
  testDir: "tests/smoke",
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "off",
    screenshot: "only-on-failure",
    locale: "en-US",
    timezoneId: "Asia/Dubai",
    extraHTTPHeaders: bypass ? { "x-vercel-protection-bypass": bypass, "x-vercel-set-bypass-cookie": "true" } : undefined,
  },
  projects: [
    { name: "smoke-desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "smoke-mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
});
