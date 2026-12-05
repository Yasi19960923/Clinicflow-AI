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
import { createWidgetSession, findWidgetClinic, resolveWidgetSession } from "@/features/conversations/widget";
import { sha256Hex } from "@/lib/security/crypto";
import type { NextRequest } from "next/server";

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

/** What the anonymous widget API sees for a bearer token. */
const widgetRequest = (token: string) => ({ headers: new Headers({ authorization: `Bearer ${token}` }) }) as unknown as NextRequest;
const invitationToken = `invite-${randomUUID()}`;
let sandboxSlug = "";
let oldWidgetToken = "";
let staffWithSession = "";

const orgRow = (id: string) => withService((tx) => tx<{ is_demo: boolean; demo_expires_at: Date | null; slug: string }[]>`select is_demo, demo_expires_at, slug from organizations where id = ${id}`).then((r) => r[0]);
const count = (q: Promise<{ n: number }[]>) => q.then((r) => r[0]!.n);

beforeAll(async () => {
  owner = await withService((tx) => identity.createUser(tx, { email: ownerEmail, password: `Synthetic-${randomUUID()}` }));
  showcase = await createDemoWorkspace("ip-hash-showcase-conversion");
  other = await createDemoWorkspace("ip-hash-showcase-other");
  // The visitor's browser session (what the sandbox cookie points at).
  await withService((tx) => tx`insert into private.auth_sessions (user_id, expires_at) values (${showcase.userId}, now() + interval '4 hours')`);
  // State the visitor can leave behind while it is still a sandbox: a pending invitation (OWNER has team:manage), an
  // anonymous widget chat, and (defensively) an app session for one of the synthetic staff.
  await withService(async (tx) => {
    await tx`insert into organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at)
      values (${showcase.orgId}, ${`invitee-${randomUUID().slice(0, 8)}@example.test`}, 'ADMIN', ${sha256Hex(invitationToken)}, ${showcase.userId}, now() + interval '7 days')`;
    sandboxSlug = (await tx<{ slug: string }[]>`select slug from organizations where id = ${showcase.orgId}`)[0]!.slug;
    staffWithSession = (await tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = ${showcase.orgId} and user_id <> ${showcase.userId} limit 1`)[0]!.user_id;
    await tx`insert into private.auth_sessions (user_id, expires_at) values (${staffWithSession}, now() + interval '4 hours')`;
  });
  oldWidgetToken = (await createWidgetSession(sandboxSlug, "en", null)).token;
  await resolveWidgetSession(widgetRequest(oldWidgetToken)); // works while it is a sandbox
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

  it("refuses a sandbox with a member who is not synthetic staff (e.g. someone who accepted a sandbox invitation)", async () => {
    const shared = await createDemoWorkspace("ip-hash-showcase-shared");
    const invitee = await withService((tx) => identity.createUser(tx, { email: `invitee-${randomUUID().slice(0, 8)}@example.test`, password: `Synthetic-${randomUUID()}` }));
    await withService((tx) => tx`insert into organization_memberships (organization_id, user_id, role) values (${shared.orgId}, ${invitee}, 'ADMIN')`);
    await expect(convert(shared.orgId, ownerEmail, `${slug}-shared`)).rejects.toThrow(/members other than the visitor and synthetic staff/);
    expect(await orgRow(shared.orgId)).toMatchObject({ is_demo: true });
    expect(await count(withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from organization_memberships where organization_id = ${shared.orgId} and status = 'ACTIVE'`))).toBeGreaterThan(1);
  });

  it("refuses a sandbox with a channel connection a webhook could route to", async () => {
    const routed = await createDemoWorkspace("ip-hash-showcase-routed");
    await withService((tx) => tx`update integration_connections set config = config || ${tx.json({ inboundAddress: `inbox-${randomUUID().slice(0, 8)}@example.test` })}
      where organization_id = ${routed.orgId} and provider = 'EMAIL'`);
    await expect(convert(routed.orgId, ownerEmail, `${slug}-routed`)).rejects.toThrow(/routable channel connection/);
    expect(await orgRow(routed.orgId)).toMatchObject({ is_demo: true });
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

  it("leaves the email-confirmed owner as the only member with usable (ACTIVE) access", async () => {
    const active = await withService((tx) => tx<{ user_id: string; confirmed: boolean }[]>`
      select m.user_id, u.email_confirmed_at is not null as confirmed from organization_memberships m join auth.users u on u.id = m.user_id
      where m.organization_id = ${showcase.orgId} and m.status = 'ACTIVE'`);
    expect(active).toEqual([{ user_id: owner, confirmed: true }]);
  });

  it("suspends the retained synthetic staff: no password, no session, no access under RLS", async () => {
    const staff = await withService((tx) => tx<{ user_id: string; status: string; email: string; has_password: boolean }[]>`
      select m.user_id, m.status, u.email, coalesce(u.encrypted_password, '') <> '' as has_password
      from organization_memberships m join auth.users u on u.id = m.user_id where m.organization_id = ${showcase.orgId} and m.user_id <> ${owner}`);
    expect(staff.length).toBeGreaterThan(0);
    // Even with a key configured and the showcase listed, a suspended staff identity cannot see it, so it stays on the mock.
    process.env.OPENAI_API_KEY = "sk-placeholder-never-sent";
    process.env.LIVE_AI_ORGANIZATION_IDS = showcase.orgId;
    resetEnvCache();
    for (const m of staff) {
      expect(m).toMatchObject({ status: "SUSPENDED", has_password: false });
      expect(m.email.endsWith(`@${STAFF_EMAIL_DOMAIN}`)).toBe(true);
      expect(await withUser(m.user_id, (tx) => tx`select 1 from organizations where id = ${showcase.orgId}`)).toHaveLength(0);
      expect(await withUser(m.user_id, (tx) => liveAccessFor(tx, showcase.orgId))).toEqual({ live: false, reason: "UNKNOWN_ORGANIZATION" });
    }
    if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved.key;
    delete process.env.LIVE_AI_ORGANIZATION_IDS;
    resetEnvCache();
    expect(await count(withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.auth_sessions where user_id = ${staffWithSession}`))).toBe(0);
  });

  it("revokes every pending invitation, so a link sent from the sandbox cannot be accepted", async () => {
    const inv = await withService((tx) => tx<{ status: string }[]>`select status from organization_invitations where organization_id = ${showcase.orgId}`);
    expect(inv.map((i) => i.status)).toEqual(["REVOKED"]);
    // The lookup app/api/invitations/accept performs for the link's token.
    const acceptable = await withService((tx) => tx`select id from organization_invitations where token_hash = ${sha256Hex(invitationToken)} and status = 'PENDING' and expires_at > now()`);
    expect(acceptable).toHaveLength(0);
  });

  it("closes the anonymous widget immediately (before live AI is activated) and invalidates old widget tokens", async () => {
    delete process.env.LIVE_AI_ORGANIZATION_IDS;
    resetEnvCache();
    await expect(resolveWidgetSession(widgetRequest(oldWidgetToken))).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await expect(createWidgetSession(slug, "en", null)).rejects.toMatchObject({ code: "NOT_FOUND", message: "Clinic not found." });
    await expect(createWidgetSession(sandboxSlug, "en", null)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await withService((tx) => findWidgetClinic(tx, slug))).toBeUndefined(); // the widget page answers 404 too
    expect(await count(withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from widget_sessions where organization_id = ${showcase.orgId}`))).toBe(0);
    // The owner cannot reopen it through the organization settings API, which merges only its own keys.
    expect((await withService((tx) => tx<{ v: boolean }[]>`select (settings->>'privateShowcase')::boolean as v from organizations where id = ${showcase.orgId}`))[0]!.v).toBe(true);
  });

  it("cannot be changed through direct database access (the Supabase Data API roles) by anyone but the owner", async () => {
    const staff = (await withService((tx) => tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = ${showcase.orgId} and status = 'SUSPENDED' limit 1`))[0]!.user_id;
    // Former visitor and suspended staff, as `authenticated` with their own JWT claims (what PostgREST runs).
    for (const u of [showcase.userId, staff]) {
      expect(await withUser(u, (tx) => tx`update organizations set settings = settings - 'privateShowcase', is_demo = true, demo_expires_at = now() - interval '1 day' where id = ${showcase.orgId} returning id`)).toHaveLength(0);
      expect(await withUser(u, (tx) => tx`update organization_memberships set status = 'ACTIVE' where organization_id = ${showcase.orgId} returning id`)).toHaveLength(0);
      await expect(withUser(u, (tx) => tx`insert into organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at)
        values (${showcase.orgId}, ${`direct-${randomUUID().slice(0, 8)}@example.test`}, 'ADMIN', ${sha256Hex(randomUUID())}, ${u}, now() + interval '1 day')`)).rejects.toThrow(/row-level security/);
      await expect(withUser(u, (tx) => tx`insert into organization_memberships (organization_id, user_id, role) values (${showcase.orgId}, ${u}, 'ADMIN')`)).rejects.toThrow(/row-level security/);
      expect(await withUser(u, (tx) => tx`select id from widget_sessions`)).toHaveLength(0);
    }
    // Anonymous Data API callers have no privileges at all.
    await expect(withService(async (tx) => {
      await tx`select set_config('role', 'anon', true)`;
      return tx`select id from organizations where id = ${showcase.orgId}`;
    })).rejects.toThrow(/permission denied/);
    expect(await orgRow(showcase.orgId)).toMatchObject({ is_demo: false, demo_expires_at: null });
    expect((await withService((tx) => tx<{ v: boolean }[]>`select (settings->>'privateShowcase')::boolean as v from organizations where id = ${showcase.orgId}`))[0]!.v).toBe(true);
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

  it("stays on the mock until listed; once listed it is live for the owner only and the widget stays closed", async () => {
    process.env.OPENAI_API_KEY = "sk-placeholder-never-sent";
    delete process.env.LIVE_AI_ORGANIZATION_IDS;
    resetEnvCache();
    try {
      expect(await withService((tx) => liveAccessFor(tx, showcase.orgId))).toEqual({ live: false, reason: "NOT_AUTHORIZED" });
      await expect(createWidgetSession(slug, "en", null)).rejects.toMatchObject({ code: "NOT_FOUND" }); // closed before activation too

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

/**
 * Requests that race the conversion. The visitor is still the sandbox OWNER until the conversion commits, so a request
 * it started just before can pass its RLS check against the old memberships. The conversion must still leave no
 * pending invitation and no active member but the owner. The conversion transaction is held open here, so the
 * concurrent request runs while it is in flight, exactly as a request arriving during the hosted run would.
 */
describe("requests racing the conversion", () => {
  const deferred = () => {
    let resolve!: () => void;
    const p = new Promise<void>((r) => (resolve = r));
    return { p, resolve };
  };

  type Sandbox = { orgId: string; userId: string };
  async function race(concurrent: (sb: Sandbox) => Promise<unknown>, seed?: (sb: Sandbox) => Promise<unknown>) {
    const sb = await createDemoWorkspace(`ip-hash-showcase-race-${randomUUID().slice(0, 6)}`);
    await seed?.(sb);
    const converted = deferred();
    const commit = deferred();
    const conv = withService(async (tx) => {
      await tx.unsafe(conversionSql(sb.orgId, ownerEmail, `showcase-race-${randomUUID().slice(0, 10)}`));
      converted.resolve();
      await commit.p;
    });
    await Promise.race([converted.p, conv]);
    const outcome = concurrent(sb).then(() => "completed", () => "refused");
    await new Promise((r) => setTimeout(r, 300)); // the concurrent request is now waiting on the conversion
    commit.resolve();
    await conv;
    const settled = await outcome;
    const state = await withService(async (tx) => ({
      pending: (await tx<{ n: number }[]>`select count(*)::int as n from organization_invitations where organization_id = ${sb.orgId} and status = 'PENDING'`)[0]!.n,
      active: await tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = ${sb.orgId} and status = 'ACTIVE'`,
    }));
    return { settled, ...state };
  }

  it("an invitation the visitor creates during the conversion never survives it", async () => {
    const r = await race((sb) => withUser(sb.userId, (tx) => tx`insert into organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at)
      values (${sb.orgId}, ${`late-${randomUUID().slice(0, 8)}@example.test`}, 'ADMIN', ${sha256Hex(`late-${randomUUID()}`)}, ${sb.userId}, now() + interval '7 days')`));
    expect(r.settled).toBe("refused"); // it waited for the conversion, then failed RLS: the visitor is no longer a member
    expect(r.pending).toBe(0);
    expect(r.active).toEqual([{ user_id: owner }]);
  });

  it("a staff membership the visitor re-activates during the conversion stays suspended", async () => {
    const r = await race((sb) => withUser(sb.userId, (tx) => tx`update organization_memberships set status = 'ACTIVE', role = 'ADMIN'
      where organization_id = ${sb.orgId} and user_id <> ${sb.userId}`));
    expect(r.active).toEqual([{ user_id: owner }]);
  });

  it("an invitation accepted during the conversion is refused (the conversion has revoked it)", async () => {
    const token = `race-accept-${randomUUID()}`;
    const r = await race(
      // The accept route's lookup (app/api/invitations/accept), run while the conversion is in flight.
      (sb) => withService(async (tx) => {
        const [inv] = await tx<{ id: string }[]>`select id from organization_invitations where organization_id = ${sb.orgId}
          and token_hash = ${sha256Hex(token)} and status = 'PENDING' and expires_at > now() for update`;
        if (!inv) throw new Error("This invitation is invalid or has expired.");
      }),
      (sb) => withService((tx) => tx`insert into organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at)
        values (${sb.orgId}, ${`early-${randomUUID().slice(0, 8)}@example.test`}, 'ADMIN', ${sha256Hex(token)}, ${sb.userId}, now() + interval '7 days')`),
    );
    expect(r.settled).toBe("refused");
    expect(r.pending).toBe(0);
    expect(r.active).toEqual([{ user_id: owner }]);
  });
});
