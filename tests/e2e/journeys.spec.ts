import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { startDemo } from "./helpers";

const DB = process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/clinicflow_e2e";

test("Scenario A: website chat widget inquiry becomes a scored WEBSITE lead", async ({ page }) => {
  await startDemo(page);
  await page.goto("/demo-site");
  await page.getByRole("button", { name: "Open chat" }).click();
  await expect(page.getByText(/You're chatting with an AI assistant/)).toBeVisible();
  await page.getByRole("button", { name: "Ask about prices" }).click();
  await expect(page.getByText(/Approved prices/)).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Type your message…").fill("I'd like to book a dermatology consultation");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/Reply with the option number/)).toBeVisible({ timeout: 30_000 });
  await page.goto("/leads?source=WEBSITE&sort=created_desc");
  const row = page.getByRole("row").filter({ hasText: "Website visitor" }).first();
  await expect(row).toBeVisible();
  await row.getByRole("link").first().click();
  await expect(page.getByText("Engagement score")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Appointment requested" }).filter({ hasText: "+30" })).toBeVisible();
});

test("new customer: register → verify email → sign in → 8-step onboarding → dashboard", async ({ page }) => {
  const email = `e2e.owner.${Date.now()}@example.com`;
  const password = "E2e-Strong-Passw0rd";
  await page.goto("/register");
  await page.getByLabel("Full name").fill("E2E Clinic Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("verification link");

  // The verification email lands in the mock outbox; read it like a mailbox would.
  const sql = postgres(DB, { onnotice: () => {} });
  const [mail] = await sql<{ body: string }[]>`select body from mock_email_outbox where to_address = ${email} order by created_at desc limit 1`;
  await sql.end();
  const link = /https?:\/\/[^\s]+\/verify-email\?token=[A-Za-z0-9_-]+/.exec(mail!.body)![0];
  await page.goto(new URL(link).pathname + new URL(link).search);
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await page.waitForURL("**/onboarding");

  await page.getByRole("button", { name: "Continue" }).click(); // 1 clinic type
  await page.getByLabel("Organization name").fill("E2E Fictional Skin Clinic");
  await page.getByRole("button", { name: "Continue" }).click(); // 2
  await page.getByLabel("Branch name").fill("Main Branch");
  await page.getByRole("button", { name: "Continue" }).click(); // 3
  await page.getByRole("button", { name: "Continue" }).click(); // 4 hours
  await page.getByLabel("Service name").fill("Skin Consultation");
  await page.getByRole("button", { name: "Continue" }).click(); // 5 services
  await page.getByLabel("First provider name").fill("Fictional Practitioner");
  await page.getByRole("button", { name: "Continue" }).click(); // 6 team
  await page.getByRole("button", { name: "Continue" }).click(); // 7 AI
  await page.getByRole("button", { name: "Create workspace" }).click(); // 8
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /E2E Fictional Skin Clinic/ })).toBeVisible();
  await page.goto("/services");
  await expect(page.getByText("Skin Consultation")).toBeVisible();
  await expect(page.getByText(/Not approved — AI won.t quote/)).toBeVisible();
});
