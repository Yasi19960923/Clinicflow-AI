import { expect, test } from "@playwright/test";
import { login, OWNER_STATE, startDemo } from "./helpers";

test.describe("public & security", () => {
  test("landing page renders with SEO metadata and CTA", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every Inquiry. Every Appointment. One Intelligent Platform.");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /^https?:\/\/[^/]+\/?$/);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
    const res = await page.request.get("/robots.txt");
    expect(await res.text()).toContain("Disallow: /dashboard");
  });

  test("protected pages and APIs reject unauthenticated access", async ({ page, request }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    const r = await request.get("/api/leads");
    expect(r.status()).toBe(401);
    expect((await r.json()).error.code).toBe("UNAUTHENTICATED");
    const wh = await request.post("/api/webhooks/whatsapp", { data: { object: "whatsapp_business_account", entry: [] }, headers: { "x-hub-signature-256": "sha256=" + "0".repeat(64) } });
    expect(wh.status()).toBe(401);
    const internal = await request.post("/api/internal/jobs/claim", { data: { workerId: "x", limit: 1 } });
    expect(internal.status()).toBe(401);
  });

  test("security headers are present", async ({ request }) => {
    const r = await request.get("/");
    const csp = r.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src")) ?? "";
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]{16,}'/);
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(r.headers()["x-content-type-options"]).toBe("nosniff");
    expect(r.headers()["x-frame-options"]).toBe("DENY");
  });
});

test.describe("isolated demo journey", () => {
  test("demo entry → simulated WhatsApp booking → inbox → appointment", async ({ page }) => {
    await startDemo(page);
    await expect(page.getByText(/Isolated demo workspace/)).toBeVisible();
    await page.goto("/demo");
    const send = async (text: string) => {
      await page.getByLabel("Message", { exact: true }).fill(text);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByText("Processing webhook…")).toBeHidden({ timeout: 30_000 });
    };
    await send("I'd like to book a laser consultation at Downtown");
    await expect(page.getByText(/Reply with the option number/)).toBeVisible();
    await send("1");
    await expect(page.getByText(/Reply YES to confirm/)).toBeVisible();
    await send("YES");
    await expect(page.getByText(/is confirmed\. Reference A-\d+/)).toBeVisible();
    await page.getByRole("link", { name: "Open this conversation in the inbox" }).click();
    await expect(page.getByLabel("Messages").getByText(/Reference A-\d+/)).toBeVisible();
    await page.goto("/appointments");
    await expect(page.getByRole("cell", { name: "Demo Customer" }).first()).toBeVisible();
  });

  test("clinical question → handover → human agent reply", async ({ page }) => {
    await startDemo(page);
    await page.goto("/demo");
    await page.getByLabel("Message", { exact: true }).fill("Is laser safe if I'm pregnant?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(/can't give medical advice/)).toBeVisible({ timeout: 30_000 });
    await page.goto("/handover");
    await page.getByRole("link", { name: "Open conversation" }).first().click();
    await expect(page.getByText("Human owns conversation")).toBeVisible();
    await page.getByLabel(/Reply/).fill("Hello, this is the clinic team. A clinician will call you today.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByLabel("Messages").getByText("A clinician will call you today.")).toBeVisible();
  });

  test("scenarios E–H execute (reminder, recovery, concurrency, tenant isolation)", async ({ page }) => {
    await startDemo(page);
    await page.goto("/demo");
    await page.getByRole("button", { name: "Fire 5 concurrent bookings" }).click();
    await expect(page.getByText(/"succeeded": 1/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Probe another tenant" }).click();
    await expect(page.getByText(/"otherTenantLeadsVisibleToYou": 0/)).toBeVisible();
    await expect(page.getByText(/rejected by RLS/)).toBeVisible();
    await page.getByRole("button", { name: "Run failure & recovery" }).click();
    await expect(page.getByText(/"status": "SUCCEEDED"/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Run reminder" }).click();
    await expect(page.getByText(/"jobStatus": "SUCCEEDED"/)).toBeVisible({ timeout: 30_000 });
  });
});

test.describe("staff workflows (seeded tenant)", () => {
  test.use({ storageState: OWNER_STATE });
  test.beforeEach(async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  });

  test("create a lead and move it through the pipeline", async ({ page }) => {
    await page.goto("/leads");
    await page.getByRole("button", { name: "New lead" }).click();
    const name = `E2E Lead ${Date.now()}`;
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Mobile number").fill(`+97150${String(Date.now()).slice(-7)}`);
    await page.getByRole("button", { name: "Create lead" }).click();
    await expect(page.getByText(/Lead L-\d+ created/)).toBeVisible();
    await page.goto(`/leads?view=pipeline&q=${encodeURIComponent(name)}`);
    await page.getByLabel(`Move ${name} to stage`).selectOption("QUALIFIED");
    await expect(page.getByText(`${name} moved to Qualified`)).toBeVisible();
  });

  test("book, reschedule and cancel an appointment", async ({ page }) => {
    await page.goto("/appointments?new=1");
    await page.getByLabel("Contact").fill("a");
    await page.getByLabel("Contact").fill("al");
    await page.locator("ul button").first().click();
    await page.getByLabel("Service").selectOption({ label: "Dermatology Consultation" });
    await page.getByRole("radio").nth(3).click();
    await page.getByRole("button", { name: "Book appointment" }).click();
    await expect(page).toHaveURL(/\/appointments\/[0-9a-f-]{36}/);
    await page.getByRole("button", { name: "Reschedule" }).click();
    await page.getByRole("dialog").getByRole("radio").nth(5).click();
    await page.getByRole("button", { name: "Move appointment" }).click();
    await expect(page.getByText("Appointment rescheduled")).toBeVisible();
    page.once("dialog", (d) => d.accept("Customer request (E2E)"));
    await page.getByRole("button", { name: "Cancel appointment" }).click();
    await expect(page.getByText("Appointment cancelled")).toBeVisible();
  });

  test("knowledge retrieval preview and AI playground", async ({ page }) => {
    await page.goto("/knowledge-base");
    await page.getByRole("button", { name: "Test retrieval" }).click();
    await expect(page.getByText("Opening hours", { exact: true }).first()).toBeVisible();
    await page.goto("/ai-agent");
    await page.getByRole("button", { name: "How much is a dermatology consultation?" }).click();
    await expect(page.getByText(/AED\s?350/).first()).toBeVisible();
  });

  test("automation center shows executions and retries a dead-letter job", async ({ page }) => {
    await page.goto("/automations");
    await expect(page.getByRole("heading", { name: "Automation center" })).toBeVisible();
    await page.getByRole("button", { name: "Retry" }).first().click();
    await expect(page.getByText("Job retried")).toBeVisible();
  });

  test("executor selector offers n8n only for job-claiming workflows; the API refuses the rest", async ({ page }) => {
    await page.goto("/automations");
    const row = (name: string) => page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
    const n8nOption = (name: string) => row(name).getByRole("combobox", { name: "Executor" }).locator('option[value="N8N"]');
    for (const [name, hint] of [["Appointment Reminder", /n8n can trigger this workflow's schedule/], ["Incoming WhatsApp Message", /n8n can receive inbound webhooks/]] as const) {
      await expect(n8nOption(name)).toBeDisabled();
      await expect(row(name).getByText(hint)).toBeVisible();
    }
    await expect(n8nOption("Website Lead Capture")).toBeEnabled();
    const href = await row("Appointment Reminder").getByRole("link", { name: "Appointment Reminder", exact: true }).getAttribute("href");
    const id = new URL(href!, page.url()).searchParams.get("wf")!;
    const res = await page.request.patch(`/api/automations/${id}`, { data: { executor: "N8N" }, headers: { origin: new URL(page.url()).origin } });
    expect(res.status()).toBe(422);
    expect((await res.json()).error.code).toBe("VALIDATION_FAILED");
  });

  test("switch to Arabic renders RTL", async ({ page }) => {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "العربية" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("link", { name: "لوحة التحكم" })).toBeVisible();
  });

  test("viewer role cannot create leads (server-enforced)", async ({ page, browser }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } }); // not the shared owner session
    const p = await ctx.newPage();
    await login(p, "viewer@nova-demo.example");
    await p.goto("/leads");
    await expect(p.getByRole("button", { name: "New lead" })).toHaveCount(0);
    const res = await p.request.post("/api/leads", { data: { fullName: "Nope", phone: "+971500000123" }, headers: { origin: new URL(p.url()).origin } });
    expect(res.status()).toBe(403);
    await ctx.close();
    void page;
  });
});
