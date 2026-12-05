/**
 * Rehearsal of the private-showcase conversion (scripts/sql/showcase-conversion.sql, docs/live-ai-and-n8n-verification.md
 * §3.2) on the local database: the exact SQL the operator runs, then the sandbox lifecycle (cleanup, reset) and every
 * access path checked against the converted organization. No request is sent anywhere; the key is a placeholder.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, withService, withUser } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { LocalShimIdentityAdmin, STAFF_EMAIL_DOMAIN } from "@/lib/auth/identity";
import { cleanupExpiredDemos, createDemoWorkspace, resetDemoWorkspace } from "@/features/demo/session";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { createWidgetSession } from "@/features/conversations/widget";

const TEMPLATE = readFileSync("scripts/sql/showcase-conversion.sql", "utf8");
const conversionSql = (sandboxId: string, ownerEmail: string, slug: string) => {
  const sql = TEMPLATE.replaceAll("__SANDBOX_ID__", sandboxId).replaceAll("__OWNER_EMAIL__", ownerEmail).replaceAll("__SHOWCASE_SLUG__", slug);
  if (/__[A-Z_]+__/.test(sql)) throw new Error("unreplaced placeholder");
  return sql;
};
const convert = (sandboxId: string, ownerEmail: string, slug: string) => withService((tx) => tx.unsafe(conversionSql(sandboxId, ownerEmail, slug)));

const identity = new LocalShimIdentityAdmin();
const saved = { key: process.env.OPENAI_API_KEY, ids: process.env.LIVE_AI_ORGANIZATION_IDS };
const ownerEmail = `showcase-owner-${randomUUID().slice(0, 8)}@example.test`;
const slug = `showcase-${randomUUID().slice(0, 12)}`;
let owner = "";
let showcase = { orgId: "", userId: "" };
let other = { orgId: "", userId: "" };

const orgRow = (id: string) => withService((tx) => tx<{ is_demo: boolean; demo_expires_at: Date | null; slug: string }[]>`select is_demo, demo_expires_at, slug from organizations where id = ${id}`).then((r) => r[0]);
const count = (q: Promise<{ n: number }[]>) => q.then((r) => r[0]!.n);

beforeAll(async () => {
  owner = await withService((tx) => identity.createUser(tx, { email: ownerEmail, password: `Synthetic-${randomUUID()}` }));
  showcase = await createDemoWorkspace("ip-hash-showcase-conversion");
  other = await createDemoWorkspace("ip-hash-showcase-other");
  // The visitor's browser session (what the sandbox cookie points at).
  await withService((tx) => tx`insert into private.auth_sessions (user_id, expires_at) values (${showcase.userId}, now() + interval '4 hours')`);
});
afterAll(async () => {
  if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = saved.key;
  if (saved.ids === undefined) delete process.env.LIVE_AI_ORGANIZATION_IDS;
  else process.env.LIVE_AI_ORGANIZATION_IDS = saved.ids;
  resetEnvCache();
  await closeDb();
});

describe("showcase conversion guards (nothing changes when a guard fails)", () => {
  it.each([
    ["an unknown or unconfirmed owner", () => convert(showcase.orgId, "nobody@example.test", slug), /owner account not found/],
    ["a demo visitor as owner", async () => convert(showcase.orgId, (await withService((tx) => tx<{ email: string }[]>`select email from auth.users where id = ${other.userId}`))[0]!.email, slug), /owner account is a demo visitor/],
    ["an invalid slug", () => convert(showcase.orgId, ownerEmail, "Bad Slug!"), /invalid showcase slug/],
    ["an organization that is not a sandbox", async () => convert((await withService((tx) => tx<{ id: string }[]>`select id from organizations where slug = 'nova-aesthetic-clinic'`))[0]!.id, ownerEmail, slug), /no demo session/],
  ])("refuses %s", async (_label, run, message) => {
    await expect(run()).rejects.toThrow(message);
    expect(await orgRow(showcase.orgId)).toMatchObject({ is_demo: true });
  });

  it("refuses a sandbox that expires within 30 minutes (cleanup could race the conversion)", async () => {
    const soon = await createDemoWorkspace("ip-hash-showcase-soon");
    await withService((tx) => tx`update organizations set demo_expires_at = now() + interval '10 minutes' where id = ${soon.orgId}`);
    await expect(convert(soon.orgId, ownerEmail, `${slug}-soon`)).rejects.toThrow(/at least 30 minutes/);
    expect(await orgRow(soon.orgId)).toMatchObject({ is_demo: true });
  });
});

describe("converted showcase: lifecycle and access", () => {
  beforeAll(async () => {
    await convert(showcase.orgId, ownerEmail, slug);
  });

  it("is a permanent organization with the owner as OWNER and the visitor fully removed", async () => {
    expect(await orgRow(showcase.orgId)).toMatchObject({ is_demo: false, demo_expires_at: null, slug });
    const members = await withService((tx) => tx<{ user_id: string; role: string; email: string; has_password: boolean }[]>`
      select m.user_id, m.role, u.email, u.encrypted_password is not null as has_password
      from organization_memberships m join auth.users u on u.id = m.user_id where m.organization_id = ${showcase.orgId}`);
    expect(members.filter((m) => m.role === "OWNER").map((m) => m.user_id)).toEqual([owner]);
    expect(members.some((m) => m.user_id === showcase.userId)).toBe(false);
    // Everyone else is a passwordless synthetic staff identity that cannot sign in.
    for (const m of members.filter((x) => x.user_id !== owner)) {
      expect(m.email.endsWith(`@${STAFF_EMAIL_DOMAIN}`)).toBe(true);
      expect(m.has_password).toBe(false);
    }
    expect(await count(withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from demo_sessions where organization_id = ${showcase.orgId}`))).toBe(0);
    expect(await count(withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.auth_sessions where user_id = ${showcase.userId}`))).toBe(0);
  });

  it("survives expired-sandbox cleanup, which still removes real expired sandboxes", async () => {
    await withService((tx) => tx`update organizations set demo_expires_at = now() - interval '1 minute' where id = ${other.orgId}`);
    expect(await cleanupExpiredDemos(identity)).toBeGreaterThanOrEqual(1);
    expect(await orgRow(other.orgId)).toBeUndefined();
    expect(await orgRow(showcase.orgId)).toMatchObject({ is_demo: false });
    const kept = await withService((tx) => tx<{ services: number; docs: number }[]>`
      select (select count(*)::int from services where organization_id = ${showcase.orgId}) as services,
             (select count(*)::int from knowledge_documents where organization_id = ${showcase.orgId}) as docs`);
    expect(kept[0]!.services).toBeGreaterThan(0);
    expect(kept[0]!.docs).toBeGreaterThan(0);
  });

  it("can no longer be reset as a sandbox, by the former visitor or by the owner", async () => {
    await expect(resetDemoWorkspace(showcase.userId, showcase.orgId, identity)).rejects.toThrow();
    await expect(resetDemoWorkspace(owner, showcase.orgId, identity)).rejects.toThrow();
    expect(await orgRow(showcase.orgId)).toMatchObject({ is_demo: false });
  });

  it("refuses a second conversion run (idempotent guard)", async () => {
    await expect(convert(showcase.orgId, ownerEmail, slug)).rejects.toThrow(/no demo session/);
  });

  it("is visible to the owner under RLS and invisible to the former visitor", async () => {
    const asOwner = await withUser(owner, (tx) => tx`select 1 from organizations where id = ${showcase.orgId}`);
    const asVisitor = await withUser(showcase.userId, (tx) => tx`select 1 from organizations where id = ${showcase.orgId}`);
    expect(asOwner).toHaveLength(1);
    expect(asVisitor).toHaveLength(0);
  });

  it("stays on the mock until listed; once listed it is live for members only and closed to the anonymous widget", async () => {
    process.env.OPENAI_API_KEY = "sk-placeholder-never-sent";
    delete process.env.LIVE_AI_ORGANIZATION_IDS;
    resetEnvCache();
    try {
      expect(await withService((tx) => liveAccessFor(tx, showcase.orgId))).toEqual({ live: false, reason: "NOT_AUTHORIZED" });
      const pre = await createWidgetSession(slug, "en", null); // not live yet: the widget still works (mock)
      expect(pre.token).toBeTruthy();

      process.env.LIVE_AI_ORGANIZATION_IDS = showcase.orgId;
      resetEnvCache();
      expect(await withService((tx) => liveAccessFor(tx, showcase.orgId))).toEqual({ live: true });
      expect(await withUser(owner, (tx) => liveAccessFor(tx, showcase.orgId))).toEqual({ live: true });
      expect(await withUser(showcase.userId, (tx) => liveAccessFor(tx, showcase.orgId))).toEqual({ live: false, reason: "UNKNOWN_ORGANIZATION" });
      await expect(createWidgetSession(slug, "en", null)).rejects.toMatchObject({ code: "NOT_FOUND", message: "Clinic not found." });
    } finally {
      process.env.OPENAI_API_KEY = saved.key ?? "";
      if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
      delete process.env.LIVE_AI_ORGANIZATION_IDS;
      resetEnvCache();
    }
  });
});
