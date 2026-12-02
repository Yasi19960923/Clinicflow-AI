import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("mobile navigation drawer and inbox without horizontal overflow", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Inbox" }).click();
  await expect(page).toHaveURL(/\/inbox/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByRole("link").filter({ hasText: /ago|yesterday/ }).first().click();
  await expect(page.getByRole("link", { name: "Back to conversations" })).toBeVisible();
});
