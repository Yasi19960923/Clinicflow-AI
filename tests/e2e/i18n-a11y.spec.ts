import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { OWNER_STATE } from "./helpers";

/**
 * Arabic/RTL, accessibility (axe, WCAG 2.1 A/AA) and CSP checks across the main routes in both locales.
 * Fails on serious/critical axe violations, horizontal overflow, console errors (incl. CSP violations)
 * and English headings in the Arabic UI.
 */
const ROUTES = [
  "/dashboard", "/analytics", "/inbox", "/handover", "/leads", "/leads?view=pipeline", "/contacts", "/follow-ups", "/appointments",
  "/calendar", "/calendar?view=month", "/services", "/ai-agent", "/knowledge-base", "/automations", "/demo", "/settings", "/settings?tab=roles",
  "/settings?tab=integrations", "/settings?tab=templates",
];
const PUBLIC = ["/", "/privacy"];

async function audit(page: Page, path: string, locale: "en" | "ar") {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  const res = await page.goto(path, { waitUntil: "networkidle" });
  expect(res?.status(), path).toBeLessThan(400);
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", locale);
  await expect(html).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  const h1 = (await page.locator("h1").first().textContent())?.trim() ?? "";
  expect(h1.length, `${path} has an h1`).toBeGreaterThan(0);
  if (locale === "ar") expect(h1, `${path} heading is Arabic`).toMatch(/[؀-ۿ]/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(1);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const blocking = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`), `${path} axe`).toEqual([]);
  expect(errors, `${path} console errors`).toEqual([]);
}

for (const locale of ["en", "ar"] as const) {
  test.describe(`${locale.toUpperCase()} UI`, () => {
    test.use({ storageState: OWNER_STATE });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    });
    for (const path of [...PUBLIC, ...ROUTES]) {
      test(`${path} — RTL/i18n, no overflow, axe, CSP`, async ({ page }) => audit(page, path, locale));
    }
  });
}

test.describe("Content-Security-Policy nonce", () => {
  test("every inline and external script carries the per-request nonce", async ({ request }) => {
    const res = await request.get("/");
    const csp = res.headers()["content-security-policy"] ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    const html = await res.text();
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag, tag).toContain(`nonce="${nonce}"`);
    const again = await request.get("/");
    expect(/'nonce-([^']+)'/.exec(again.headers()["content-security-policy"] ?? "")?.[1]).not.toBe(nonce);
  });

  test("an injected inline script without the nonce is blocked (stored-XSS simulation)", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) violations.push(m.text()); });
    // Serve the real page with its real CSP header, but with an attacker-controlled inline script in the HTML.
    await page.route("**/privacy", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace("</body>", "<script>window.__cspBypass = true</script></body>");
      await route.fulfill({ response, body });
    });
    await page.goto("/privacy");
    expect(await page.evaluate(() => (window as unknown as { __cspBypass?: boolean }).__cspBypass === true)).toBe(false);
    expect(violations.length).toBeGreaterThan(0);
  });
});

test.describe("Arabic notifications menu", () => {
  test.use({ storageState: OWNER_STATE });

  test("keeps the original title and the body under the translated category heading", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: "ar", url: baseURL! }]);
    await page.goto("/dashboard");
    const api = await page.request.get("/api/notifications");
    const items = ((await api.json()) as { data: { items: Array<{ title: string; body: string; category: string }> } }).data.items;
    const withBody = items.find((n) => n.body);
    expect(withBody, "seeded data has a notification with a body").toBeTruthy();
    await page.getByRole("button", { name: /الإشعارات/ }).click();
    const menu = page.getByRole("menu");
    const item = menu.getByTestId("notification-item").filter({ hasText: withBody!.body }).first();
    await expect(item).toBeVisible();
    await expect(item).toContainText(withBody!.title);
    await expect(item.locator("span.font-medium")).toHaveText(/[\u0600-\u06FF]/);
  });
});
