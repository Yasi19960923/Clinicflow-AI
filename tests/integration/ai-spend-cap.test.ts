import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { runAgentTurn } from "@/features/ai-agent/agent";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";
import type { AgentProvider, ProviderInput } from "@/features/ai-agent/providers/types";
import { orgBySlug } from "../support/fixtures";
import { clearAllowances, grantLiveAllowance } from "../support/ai-allowance";

afterAll(closeDb);

const MODEL = "gpt-5.4-mini";
async function resetLedger() {
  await withService(async (tx) => {
    await tx`delete from ai_usage_events where provider = 'openai'`;
    await tx`delete from private.ai_spend_reservations`;
    await tx`delete from private.ai_spend_days`;
  });
}
// Both seeded clinics are live with an allowance far above the deployment-wide cap, so the cap is what binds here
// (per-organization budgets: tests/integration/ai-org-budget.test.ts).
beforeEach(async () => {
  await resetLedger();
  await clearAllowances();
  await grantLiveAllowance([await orgBySlug("crescent-dental-studio"), await orgBySlug("nova-aesthetic-clinic")]);
});
afterEach(async () => {
  await resetLedger();
  await clearAllowances();
});

/** A provider that reports itself as live ("openai"), reserves through the guard, and delegates to the mock — no network. */
function fakeLive(model = MODEL) {
  const mock = new MockAgentProvider();
  const p = {
    calls: 0,
    name: "openai" as const,
    model,
    async respond(i: ProviderInput) {
      await i.liveCall({ kind: "RESPONSE", model, inputTokensUpperBound: 2_000, maxOutputTokens: i.maxOutputTokens }, async () => {
        p.calls++;
        return { value: null, usage: { inputTokens: 1_000, outputTokens: 100 } };
      });
      return mock.respond(i);
    },
  };
  return p;
}

async function turn(provider: AgentProvider, orgId: string) {
  return withService((tx) => runAgentTurn(tx, { orgId, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider }));
}

describe("deployment-wide daily spend cap (OPENAI_DAILY_SPEND_CAP_USD, default $0.50)", () => {
  it("skips the live provider once today's committed live spend reaches the cap", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    // Spend committed by ANOTHER tenant counts: the ledger is deployment-wide.
    await withService((tx) => tx`insert into private.ai_spend_days (day, committed_micro_usd) values ((now() at time zone 'UTC')::date, 500000)`);
    const live = fakeLive();
    const r = await turn(live, orgId);
    expect(r.outcome).toBe("BUDGET_EXCEEDED");
    expect(r.decision.requires_human).toBe(true);
    expect(live.calls).toBe(0);

    // The mock provider costs nothing and is never capped.
    const mock = await turn(new MockAgentProvider(), orgId);
    expect(mock.outcome).not.toBe("BUDGET_EXCEEDED");
  });

  it("refuses the call when the remaining budget is smaller than the request's worst case", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    // Worst case = 2,000 × 0.75 + 600 × 4.5 = 4,200 micro-USD; only 1,000 of the $0.50 default cap remains.
    await withService((tx) => tx`insert into private.ai_spend_days (day, committed_micro_usd) values ((now() at time zone 'UTC')::date, 499000)`);
    await withService((tx) => tx`update ai_configurations set max_output_tokens = 600 where organization_id = ${orgId}`);
    const live = fakeLive();
    const r = await turn(live, orgId);
    expect(r.outcome).toBe("BUDGET_EXCEEDED");
    expect(live.calls).toBe(0);
  });

  it("calls the live provider while under the cap and settles the reservation to the reported usage", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const live = fakeLive();
    const r = await turn(live, orgId);
    expect(live.calls).toBe(1);
    expect(r.outcome).not.toBe("BUDGET_EXCEEDED");
    const [res] = await withService((tx) => tx<{ status: string; charged: number; reserved: number; org: string }[]>`
      select status, charged_micro_usd::float8 as charged, reserved_micro_usd::float8 as reserved, organization_id as org from private.ai_spend_reservations`);
    expect(res).toMatchObject({ status: "SETTLED", charged: 1_200, org: orgId }); // 1,000 × 0.75 + 100 × 4.5
    expect(res!.reserved).toBeGreaterThan(res!.charged);
    const [day] = await withService((tx) => tx<{ m: number }[]>`select committed_micro_usd::float8 as m from private.ai_spend_days`);
    expect(day!.m).toBe(1_200); // the unused part of the reservation was released
  });

  it("fails closed for the deprecated gpt-5-mini (no reservation, no call, no fallback)", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const live = fakeLive("gpt-5-mini");
    const r = await turn(live, orgId);
    expect(live.calls).toBe(0);
    expect(r.outcome).toBe("ERROR");
    expect(r.decision.requires_human).toBe(true);
    expect(r.provider).toBe("openai"); // the turn is handed over, not silently answered by another provider
    const [n] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.ai_spend_reservations`);
    expect(n!.n).toBe(0);
  });

  it("fails closed for a model without verified pricing (no reservation, no call)", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const live = fakeLive("unpriced-model-x");
    const r = await turn(live, orgId);
    expect(live.calls).toBe(0);
    expect(r.outcome).toBe("ERROR");
    expect(r.decision.requires_human).toBe(true);
    const [n] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.ai_spend_reservations`);
    expect(n!.n).toBe(0);
  });
});
