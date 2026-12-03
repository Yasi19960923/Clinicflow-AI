import { expect, type Page } from "@playwright/test";

/** Authenticated owner session saved by auth.setup.ts (gitignored). */
export const OWNER_STATE = "tests/e2e/.auth/owner.json";

export const PASSWORD = process.env.SEED_USER_PASSWORD ?? "ClinicFlow-Local-Only-2026!";

export async function login(page: Page, email = "owner@nova-demo.example") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
}

export async function startDemo(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Launch Interactive Demo" }).first().click();
  await page.waitForURL("**/dashboard", { timeout: 45_000 });
}
