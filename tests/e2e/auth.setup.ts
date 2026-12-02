import { test as setup } from "@playwright/test";
import { login, OWNER_STATE } from "./helpers";

/**
 * Logs in once and shares the authenticated state with the other specs. This keeps the suite well
 * under the production login rate limits (10/IP/5 min, 8/email/15 min) instead of weakening them.
 */
setup("authenticate seeded owner", async ({ page }) => {
  await login(page);
  await page.context().storageState({ path: OWNER_STATE });
});
