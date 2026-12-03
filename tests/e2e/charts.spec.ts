import { expect, test, type Locator, type Page } from "@playwright/test";
import { OWNER_STATE } from "./helpers";

/**
 * Regression tests for chart interaction (PR #1 review): the visual chart must stay hoverable
 * (Recharts tooltips) while remaining hidden from assistive technology and out of the tab order.
 * The accessible alternative is the table view toggled from each chart's header.
 */
test.use({ storageState: OWNER_STATE });

const CHARTS = {
  en: { dashboardTrend: "Leads and bookings per day", dashboardStatus: "Appointment status", analyticsTrend: "Lead acquisition & bookings" },
  ar: { dashboardTrend: "العملاء المحتملون والحجوزات يومياً", dashboardStatus: "حالة المواعيد", analyticsTrend: "اكتساب العملاء المحتملين والحجوزات" },
} as const;

const chartFigure = (page: Page, title: string) => page.locator("figure").filter({ has: page.locator("figcaption", { hasText: title }) });

/** Moves the pointer across the plot area until a tooltip appears (data points are not evenly spaced). */
async function hoverUntilTooltip(page: Page, figure: Locator) {
  const surface = figure.locator(".recharts-surface").first();
  await expect(surface).toBeVisible();
  await surface.scrollIntoViewIfNeeded(); // pointer coordinates must be inside the viewport
  const box = (await surface.boundingBox())!;
  const tooltip = figure.getByTestId("chart-tooltip");
  for (const fx of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    await page.mouse.move(box.x + box.width * fx, box.y + box.height * 0.5);
    if (await tooltip.isVisible().catch(() => false)) return tooltip;
  }
  return tooltip;
}

async function assertNotFocusable(page: Page) {
  // Nothing inside a chart's aria-hidden visual may be focusable…
  const focusables = await page.evaluate(() =>
    document.querySelectorAll('figure [aria-hidden="true"] :is(a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]))').length,
  );
  expect(focusables).toBe(0);
  // …and real keyboard navigation never lands inside one.
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('figure [aria-hidden="true"]')));
    expect(inside, `Tab stop ${i + 1} is inside a hidden chart`).toBe(false);
  }
}

for (const locale of ["en", "ar"] as const) {
  test.describe(`charts (${locale.toUpperCase()})`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    });

    test("dashboard trend and status charts show tooltips on hover", async ({ page }) => {
      await page.goto("/dashboard");
      for (const title of [CHARTS[locale].dashboardTrend, CHARTS[locale].dashboardStatus]) {
        const figure = chartFigure(page, title);
        const tooltip = await hoverUntilTooltip(page, figure);
        await expect(tooltip, `${title} tooltip`).toBeVisible();
        await expect(tooltip).not.toBeEmpty();
        // Tooltip is visual-only: it lives inside the aria-hidden chart container.
        expect(await tooltip.evaluate((el) => Boolean(el.closest('[aria-hidden="true"]')))).toBe(true);
        await page.mouse.move(0, 0);
      }
    });

    test("analytics trend chart shows a tooltip on hover", async ({ page }) => {
      await page.goto("/analytics");
      const tooltip = await hoverUntilTooltip(page, chartFigure(page, CHARTS[locale].analyticsTrend));
      await expect(tooltip).toBeVisible();
    });

    test("charts stay out of the tab order and the table alternative still works", async ({ page }) => {
      await page.goto("/dashboard");
      await assertNotFocusable(page);
      const figure = chartFigure(page, CHARTS[locale].dashboardTrend);
      const toggle = figure.getByRole("button", { pressed: false });
      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(figure.locator("table")).toBeVisible();
      await expect(figure.getByRole("button", { pressed: true })).toBeFocused();
    });
  });
}
