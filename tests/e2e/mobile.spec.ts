import { expect, test } from "@playwright/test";
import { OWNER_STATE } from "./helpers";

test.use({ storageState: OWNER_STATE });

test("mobile navigation drawer and inbox without horizontal overflow", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Inbox" }).click();
  await expect(page).toHaveURL(/\/inbox/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByRole("link").filter({ hasText: /ago|yesterday/ }).first().click();
  await expect(page.getByRole("link", { name: "Back to conversations" })).toBeVisible();
});

test("Arabic RTL on mobile: drawer opens from the start (right) edge and pages do not overflow", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "NEXT_LOCALE", value: "ar", url: baseURL! }]);
  await page.goto("/dashboard");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByRole("button", { name: "فتح القائمة" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  const box = await drawer.boundingBox();
  const width = page.viewportSize()!.width;
  expect(Math.round(box!.x + box!.width)).toBeGreaterThanOrEqual(width - 1); // anchored to the right edge in RTL
  await drawer.getByRole("link", { name: "صندوق الرسائل" }).click();
  await expect(page).toHaveURL(/\/inbox/);
  for (const path of ["/dashboard", "/inbox", "/leads", "/appointments", "/calendar", "/follow-ups", "/services", "/automations", "/settings?tab=roles"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toHaveText(/[؀-ۿ]/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(1);
  }
});

for (const [locale, title] of [["en", "Leads and bookings per day"], ["ar", "العملاء المحتملون والحجوزات يومياً"]] as const) {
  test(`chart tooltip responds to touch on mobile (${locale.toUpperCase()})`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    await page.goto("/dashboard");
    const figure = page.locator("figure").filter({ has: page.locator("figcaption", { hasText: title }) });
    const surface = figure.locator(".recharts-surface").first();
    await surface.scrollIntoViewIfNeeded();
    const box = (await surface.boundingBox())!;
    let shown = false;
    for (const fx of [0.5, 0.3, 0.7]) {
      await page.touchscreen.tap(box.x + box.width * fx, box.y + box.height * 0.5);
      if (await figure.getByTestId("chart-tooltip").isVisible().catch(() => false)) { shown = true; break; }
    }
    expect(shown).toBe(true);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
