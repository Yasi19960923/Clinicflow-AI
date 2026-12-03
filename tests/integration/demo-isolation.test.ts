/**
 * Public demo sandboxes (local identity backend): isolated from each other, unreachable after expiry and cleaned up,
 * and every AI turn — playground included — counts against a quota that a sandbox reset does not refill.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, withService, withUser } from "@/lib/db";
import { cleanupExpiredDemos, createDemoWorkspace, resetDemoWorkspace } from "@/features/demo/session";
import { runAgentTurn } from "@/features/ai-agent/agent";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";

afterAll(closeDb);

const turn = (orgId: string) =>
  withService((tx) => runAgentTurn(tx, { orgId, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider: new MockAgentProvider() }));

describe("demo sandboxes", () => {
  it("are isolated from each other and from seeded tenants", async () => {
    const a = await createDemoWorkspace("ip-hash-demo-iso-a");
    const b = await createDemoWorkspace("ip-hash-demo-iso-b");
    const visible = await withUser(a.userId, (tx) => tx<{ organization_id: string }[]>`select distinct organization_id from contacts`);
    expect(visible.map((r) => r.organization_id)).toEqual([a.orgId]);
    const crossUpdate = await withUser(a.userId, (tx) => tx`update contacts set full_name = 'x' where organization_id = ${b.orgId} returning id`);
    expect(crossUpdate).toHaveLength(0);
    await expect(resetDemoWorkspace(a.userId, b.orgId)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("expire: membership is no longer active and cleanup removes the sandbox and its synthetic users", async () => {
    const ws = await createDemoWorkspace("ip-hash-demo-expiry");
    await withService((tx) => tx`update organizations set demo_expires_at = now() - interval '1 minute' where id = ${ws.orgId}`);
    const reachable = await withUser(ws.userId, (tx) => tx`select 1 from organization_memberships m join organizations o on o.id = m.organization_id
      where m.user_id = ${ws.userId} and (not o.is_demo or o.demo_expires_at > now())`);
    expect(reachable).toHaveLength(0); // the same predicate lib/auth/context.ts uses to resolve the active org
    expect(await cleanupExpiredDemos()).toBeGreaterThanOrEqual(1);
    const [left] = await withService((tx) => tx<{ orgs: number; users: number }[]>`select
      (select count(*)::int from organizations where id = ${ws.orgId}) as orgs, (select count(*)::int from auth.users where id = ${ws.userId}) as users`);
    expect(left).toEqual({ orgs: 0, users: 0 });
  });

  it("count playground turns against the AI quota, and a reset does not refill it", async () => {
    const ws = await createDemoWorkspace("ip-hash-demo-quota");
    await withService((tx) => tx`update demo_sessions set ai_requests_limit = 2 where organization_id = ${ws.orgId}`);
    expect((await turn(ws.orgId)).outcome).not.toBe("BUDGET_EXCEEDED");
    const { orgId } = await resetDemoWorkspace(ws.userId, ws.orgId);
    await withService((tx) => tx`update demo_sessions set ai_requests_limit = 2 where organization_id = ${orgId}`);
    const [s] = await withService((tx) => tx<{ used: number; expires: Date }[]>`select ai_requests_used as used, expires_at as expires from demo_sessions where organization_id = ${orgId}`);
    expect(s!.used).toBe(1);
    expect((await turn(orgId)).outcome).not.toBe("BUDGET_EXCEEDED");
    expect((await turn(orgId)).outcome).toBe("BUDGET_EXCEEDED");
  });
});
