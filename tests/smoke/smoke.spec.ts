import { expect, test, type Page } from "@playwright/test";

/**
 * Production-preview smoke tests (see playwright.smoke.config.ts). Read-only unless SMOKE_DEMO=1.
 * Every assertion is about configuration and safety, not data: they must pass against an empty or seeded deployment.
 */
const https = (process.env.SMOKE_BASE_URL ?? "").startsWith("https://");

function collectConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

test.describe("public surface (read-only)", () => {
  test("health endpoint is up and exposes no diagnostics anonymously @mobile", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.diagnostics).toBeUndefined();
    expect(res.headers()["cache-control"]).toContain("no-store");
  });

  test("landing page renders with a nonce CSP and security headers @mobile", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);
    const h = res!.headers();
    const csp = h["content-security-policy"] ?? "";
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=_-]{16,}'/);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'"); // production build
    expect(csp).toContain("frame-ancestors 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    if (https) expect(h["strict-transport-security"]).toContain("max-age=");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Launch Interactive Demo" }).first()).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("Arabic renders right-to-left @mobile", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: "ar", url: baseURL! }]);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  });

  test("login and registration pages render", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();
    await page.goto("/register");
    await expect(page.getByLabel("Email")).toBeVisible();
  });

  test("protected pages and APIs require authentication", async ({ page, request }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    for (const path of ["/api/leads", "/api/contacts", "/api/conversations", "/api/settings/integrations"]) {
      const res = await request.get(path);
      expect([401, 403, 404, 405], `${path} → ${res.status()}`).toContain(res.status());
      expect(res.status(), path).not.toBe(200);
    }
  });

  test("machine endpoints reject unauthenticated callers", async ({ request }) => {
    const sched = await request.get("/api/internal/scheduler");
    expect([401, 403]).toContain(sched.status());
    const wrongBearer = await request.get("/api/internal/scheduler", { headers: { authorization: "Bearer not-the-secret" } });
    expect([401, 403]).toContain(wrongBearer.status());
    const verify = await request.get("/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=smoke");
    expect(verify.status()).toBe(403);
  });

  test("development-only tools are not exposed", async ({ request }) => {
    const res = await request.get("/dev/mailbox");
    expect(res.status()).toBe(404);
  });

  test("robots and sitemap are served; app pages are noindex", async ({ request }) => {
    expect((await request.get("/robots.txt")).status()).toBe(200);
    expect((await request.get("/sitemap.xml")).status()).toBe(200);
    const res = await request.get("/dashboard", { maxRedirects: 0 });
    expect(res.headers()["x-robots-tag"]).toContain("noindex");
  });
});

test.describe("demo sandbox (opt-in: SMOKE_DEMO=1)", () => {
  test.skip(process.env.SMOKE_DEMO !== "1", "Creates one isolated, expiring demo sandbox; enable with SMOKE_DEMO=1.");

  test("a visitor gets an isolated sandbox with live messaging disabled", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Launch Interactive Demo" }).first().click();
    await page.waitForURL("**/dashboard", { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

    const health = await (await page.request.get("/api/health")).json();
    expect(health.diagnostics?.demoMode).toBe(true);
    expect(health.diagnostics?.liveMessaging).toBe(false);

    // Session cookie flags.
    const cookies = await page.context().cookies();
    const session = cookies.find((c) => c.name === "cf_session");
    expect(session?.httpOnly).toBe(true);
    if (https) expect(session?.secure).toBe(true);

    // The sandbox is a demo tenant and cannot create permanent organizations.
    // A valid payload, so the refusal comes from the demo guard rather than validation.
    const hours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "09:00", closes: "18:00", closed: false }));
    const onboarding = await page.request.post("/api/onboarding", {
      headers: { origin: new URL(page.url()).origin },
      data: {
        clinicType: "AESTHETIC", organizationName: "Smoke Test Clinic", branch: { name: "Main", city: "Dubai" }, hours,
        services: [{ name: "Consultation", category: "GENERAL", durationMinutes: 30, priceAed: null }],
        provider: { name: "Dr Smoke", title: "Physician" }, aiEnabled: false, defaultLanguage: "en",
      },
    });
    expect(onboarding.status()).toBe(403);
    expect(await onboarding.text()).toContain("Demo visitors cannot create organizations");
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
