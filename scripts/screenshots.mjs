/**
 * Captures screenshots of the REAL running application into docs/screenshots/.
 * Start the app first (pnpm build && pnpm start, or pnpm dev) with seeded data.
 *   APP_URL=http://localhost:3000 pnpm screenshots
 */
import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.env.APP_URL ?? "http://localhost:3000";
const out = new URL("../docs/screenshots/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const password = process.env.SEED_USER_PASSWORD ?? "ClinicFlow-Local-Only-2026!";

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "light", timezoneId: "Asia/Dubai" });
const page = await ctx.newPage();
await page.goto(`${base}/`);
await page.waitForLoadState("networkidle");
await page.screenshot({ path: `${out}landing.png` });
await page.goto(`${base}/login`);
await page.getByLabel("Email").fill("owner@nova-demo.example");
await page.getByLabel("Password").fill(password);
await page.getByRole("button", { name: "Sign in" }).first().click();
await page.waitForURL("**/dashboard");

const shots = [
  ["dashboard", "/dashboard"], ["crm-leads", "/leads"], ["crm-pipeline", "/leads?view=pipeline"], ["calendar", "/calendar?view=week"],
  ["knowledge-base", "/knowledge-base"], ["automations", "/automations"], ["analytics", "/analytics"], ["handover", "/handover"], ["settings-permissions", "/settings?tab=roles"],
];
for (const [name, path] of shots) {
  await page.goto(`${base}${path}`);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${out}${name}.png`, fullPage: name !== "crm-pipeline" });
}
// Inbox: open the first handover conversation.
await page.goto(`${base}/handover`);
const link = page.getByRole("link", { name: "Open conversation" }).first();
if (await link.count()) { await link.click(); await page.waitForLoadState("networkidle"); await page.screenshot({ path: `${out}inbox.png` }); }
// AI playground with a real exchange.
await page.goto(`${base}/ai-agent`);
await page.getByRole("button", { name: "How much is a dermatology consultation?" }).click();
await page.getByText(/AED\s?350/).first().waitFor();
await page.getByRole("button", { name: "Is laser safe if I'm pregnant?" }).click();
await page.getByText(/clinical team/).first().waitFor();
await page.screenshot({ path: `${out}ai-agent-playground.png`, fullPage: true });
// Arabic RTL dashboard.
await ctx.addCookies([{ name: "NEXT_LOCALE", value: "ar", url: base }]);
await page.goto(`${base}/dashboard`);
await page.waitForLoadState("networkidle");
await page.screenshot({ path: `${out}dashboard-arabic-rtl.png` });
for (const [name, path] of [["crm-pipeline-arabic", "/leads?view=pipeline"], ["calendar-arabic", "/calendar?view=week"], ["automations-arabic", "/automations"], ["settings-arabic", "/settings?tab=roles"]]) {
  await page.goto(`${base}${path}`);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${out}${name}.png` });
}
await page.goto(`${base}/handover`);
const arLink = page.locator('a[href^="/inbox/"]').first();
if (await arLink.count()) { await arLink.click(); await page.waitForLoadState("networkidle"); await page.screenshot({ path: `${out}inbox-arabic.png` }); }
await ctx.addCookies([{ name: "NEXT_LOCALE", value: "en", url: base }]);
await ctx.close();

// Mobile.
const m = await browser.newContext({ ...devices["iPhone 13"], timezoneId: "Asia/Dubai" });
const mp = await m.newPage();
await mp.goto(`${base}/login`);
await mp.getByLabel("Email").fill("owner@nova-demo.example");
await mp.getByLabel("Password").fill(password);
await mp.getByRole("button", { name: "Sign in" }).first().click();
await mp.waitForURL("**/dashboard");
await mp.screenshot({ path: `${out}mobile-dashboard.png` });
await mp.goto(`${base}/inbox`);
await mp.waitForLoadState("networkidle");
await mp.screenshot({ path: `${out}mobile-inbox.png` });
await m.addCookies([{ name: "NEXT_LOCALE", value: "ar", url: base }]);
await mp.goto(`${base}/dashboard`);
await mp.waitForLoadState("networkidle");
await mp.screenshot({ path: `${out}mobile-dashboard-arabic.png` });
await mp.getByRole("button", { name: "فتح القائمة" }).click();
await mp.getByRole("dialog").waitFor();
await mp.screenshot({ path: `${out}mobile-menu-arabic.png` });
await m.close();

// Website widget on the fictional demo site (uses an isolated demo sandbox).
const w = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
const wp = await w.newPage();
await wp.goto(`${base}/`);
await wp.getByRole("button", { name: "Launch Interactive Demo" }).first().click();
await wp.waitForURL("**/dashboard", { timeout: 60000 });
await wp.goto(`${base}/demo-site`);
await wp.getByRole("button", { name: "Open chat" }).click();
await wp.getByRole("button", { name: "Ask about prices" }).click();
await wp.getByText(/Approved prices/).waitFor();
await wp.screenshot({ path: `${out}website-widget.png` });
await w.close();
await browser.close();
console.log(`screenshots written to ${out}`);
