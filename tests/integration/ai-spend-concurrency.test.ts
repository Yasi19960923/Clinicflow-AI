/**
 * Regression for the PR #2 review finding "Reserve spend atomically before admitting live calls":
 * concurrent live turns must not be able to exceed the deployment-wide daily cap together.
 * The cap is set to $0.025 for this file (env is read lazily and test files are isolated).
 */
process.env.OPENAI_DAILY_SPEND_CAP_USD = "0.025";

import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { runAgentTurn } from "@/features/ai-agent/agent";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";
import type { AgentProvider, ProviderInput } from "@/features/ai-agent/providers/types";
import { orgBySlug } from "../support/fixtures";
import { clearAllowances, grantLiveAllowance } from "../support/ai-allowance";

afterAll(closeDb);

const MODEL = "gpt-5.4-mini"; // priced model (lib/openai/client.ts): $0.75 / $4.50 per 1M input / output tokens (verified 2026-12-03)
const CAP_MICRO = 25_000; // $0.025
const INPUT_BOUND = 4_000; // tokens the fake provider declares as its request's input upper bound
const REPORTED = { inputTokens: 2_000, outputTokens: 600 }; // what the fake "provider" reports per request

async function resetLedger() {
  await withService(async (tx) => {
    await tx`delete from ai_usage_events where provider = 'openai'`;
    const [t] = await tx<{ t: string | null }[]>`select to_regclass('private.ai_spend_reservations')::text as t`;
    if (t?.t) {
      await tx`delete from private.ai_spend_reservations`;
      await tx`delete from private.ai_spend_days`;
    }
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

/** Reports itself as live, sleeps like a network call, and goes through the spend guard when the agent provides one. */
function slowFakeLive() {
  const mock = new MockAgentProvider();
  const p = {
    networkCalls: 0,
    name: "openai" as const,
    model: MODEL,
    async respond(input: ProviderInput) {
      const send = async () => {
        p.networkCalls++;
        await new Promise((r) => setTimeout(r, 150));
        return { value: null, usage: REPORTED };
      };
      const guard = (input as { liveCall?: ProviderInput["liveCall"] }).liveCall;
      if (guard) await guard({ kind: "RESPONSE", model: MODEL, inputTokensUpperBound: INPUT_BOUND, maxOutputTokens: input.maxOutputTokens }, send);
      else await send();
      const out = await mock.respond(input);
      return { decision: out.decision, usage: { ...REPORTED, source: "PROVIDER_REPORTED" as const } };
    },
  };
  return p;
}

async function chargedTodayMicro(): Promise<number> {
  return withService(async (tx) => {
    const [t] = await tx<{ t: string | null }[]>`select to_regclass('private.ai_spend_days')::text as t`;
    if (t?.t) {
      const [d] = await tx<{ m: number }[]>`select coalesce(sum(committed_micro_usd), 0)::float8 as m from private.ai_spend_days`;
      return Number(d?.m ?? 0);
    }
    const [u] = await tx<{ m: number }[]>`select coalesce(sum(estimated_cost_micro_usd), 0)::float8 as m from ai_usage_events where provider = 'openai'`;
    return Number(u?.m ?? 0);
  });
}

describe("concurrent live AI turns share one atomic deployment-wide budget", () => {
  it("never lets parallel turns exceed the daily cap", async () => {
    const orgs = [await orgBySlug("crescent-dental-studio"), await orgBySlug("nova-aesthetic-clinic")];
    await withService((tx) => tx`update ai_configurations set daily_request_budget = 100000, max_output_tokens = 600`);
    const provider = slowFakeLive();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        withService((tx) => runAgentTurn(tx, { orgId: orgs[i % 2]!, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider: provider as AgentProvider })),
      ),
    );
    // Reported cost per request: 2,000 × 0.75 + 600 × 4.5 = 4,200 micro-USD; the reserved upper bound is
    // 4,000 × 0.75 + 600 × 4.5 = 5,700, so at most floor(25,000 / 5,700) = 4 requests may be admitted.
    expect(provider.networkCalls).toBeLessThanOrEqual(4);
    expect(provider.networkCalls).toBeGreaterThan(0);
    expect(await chargedTodayMicro()).toBeLessThanOrEqual(CAP_MICRO);
    const blocked = results.filter((r) => r.outcome === "BUDGET_EXCEEDED");
    expect(blocked.length).toBe(10 - provider.networkCalls);
    for (const r of blocked) expect(r.decision.requires_human).toBe(true);
  });
});

describe("spend ledger: atomic reservations, reconciliation and failure handling", () => {
  const ledger = async () =>
    withService(async (tx) => ({
      committed: Number((await tx<{ m: number }[]>`select coalesce(sum(committed_micro_usd), 0)::float8 as m from private.ai_spend_days`)[0]?.m ?? 0),
      rows: await tx<{ id: string; status: string; charged: number }[]>`select id, status, charged_micro_usd::float8 as charged from private.ai_spend_reservations order by created_at`,
    }));

  it("admits exactly floor(cap / cost) of 40 parallel reservations", async () => {
    const { reserveSpend } = await import("@/features/ai-agent/spend");
    const org = await orgBySlug("nova-aesthetic-clinic");
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, () => reserveSpend({ orgId: org, kind: "RESPONSE", model: MODEL, microUsd: 300, capMicroUsd: 2_000 })),
    );
    const admitted = results.filter((r) => r.status === "fulfilled").length;
    expect(admitted).toBe(6); // 6 × 300 = 1,800 <= 2,000 < 7 × 300
    for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect((await ledger()).committed).toBe(1_800);
  });

  it("responses and embeddings (any tenant, any kind) draw on the same budget", async () => {
    const { guardedLiveCall } = await import("@/features/ai-agent/spend");
    const [a, b] = [await orgBySlug("nova-aesthetic-clinic"), await orgBySlug("crescent-dental-studio")];
    let sent = 0;
    const ok = async () => ({ value: ++sent, usage: null }); // no usage reported → stays charged at the bound
    // RESPONSE: 4,000 × 0.75 + 600 × 4.5 = 5,700; EMBEDDING: 100,000 × 0.02 = 2,000. Cap 9,000: a second embedding would make 9,700.
    await guardedLiveCall({ orgId: a }, { kind: "RESPONSE", model: MODEL, inputTokensUpperBound: 4_000, maxOutputTokens: 600 }, ok, { capMicroUsd: 9_000 });
    await guardedLiveCall({ orgId: b }, { kind: "EMBEDDING", model: "text-embedding-3-small", inputTokensUpperBound: 100_000, maxOutputTokens: 0 }, ok, { capMicroUsd: 9_000 });
    await expect(
      guardedLiveCall({ orgId: b }, { kind: "EMBEDDING", model: "text-embedding-3-small", inputTokensUpperBound: 100_000, maxOutputTokens: 0 }, ok, { capMicroUsd: 9_000 }),
    ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(sent).toBe(2);
    const l = await ledger();
    expect(l.committed).toBe(7_700);
    expect(l.rows.map((r) => r.status)).toEqual(["UNCERTAIN", "UNCERTAIN"]);
  });

  it("releases a provider-rejected request, keeps a timed-out one charged, and expires abandoned reservations charged", async () => {
    const { guardedLiveCall, reserveSpend, settleSpend } = await import("@/features/ai-agent/spend");
    const { pricingFor } = await import("@/lib/openai/client");
    const org = await orgBySlug("nova-aesthetic-clinic");
    const req = { kind: "RESPONSE" as const, model: MODEL, inputTokensUpperBound: 4_000, maxOutputTokens: 600 }; // bound 5,700
    const rejected = Object.assign(new Error("bad request"), { status: 400 });
    await expect(guardedLiveCall({ orgId: org }, req, async () => { throw rejected; }, { capMicroUsd: 100_000 })).rejects.toBe(rejected);
    const timeout = Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" });
    await expect(guardedLiveCall({ orgId: org }, req, async () => { throw timeout; }, { capMicroUsd: 100_000 })).rejects.toBe(timeout);
    const serverError = Object.assign(new Error("upstream"), { status: 502 });
    await expect(guardedLiveCall({ orgId: org }, req, async () => { throw serverError; }, { capMicroUsd: 100_000 })).rejects.toBe(serverError);
    let l = await ledger();
    expect(l.rows.map((r) => [r.status, r.charged])).toEqual([["RELEASED", 0], ["UNCERTAIN", 5_700], ["UNCERTAIN", 5_700]]);
    expect(l.committed).toBe(11_400);

    // Abandoned: reserved, never settled (process died). A later reservation expires it but it stays charged.
    const abandoned = await reserveSpend({ orgId: org, kind: "RESPONSE", model: MODEL, microUsd: 1_000, capMicroUsd: 100_000, ttlMs: 1 });
    await new Promise((r) => setTimeout(r, 20));
    await reserveSpend({ orgId: org, kind: "RESPONSE", model: MODEL, microUsd: 1, capMicroUsd: 100_000 });
    l = await ledger();
    expect(l.rows.find((r) => r.id === abandoned)).toMatchObject({ status: "EXPIRED", charged: 1_000 });
    expect(l.committed).toBe(12_401);
    // A late provider report still reconciles an expired reservation to its actual usage.
    await settleSpend(abandoned, pricingFor(MODEL)!, { inputTokens: 400, outputTokens: 100 }); // 300 + 450 = 750
    l = await ledger();
    expect(l.rows.find((r) => r.id === abandoned)).toMatchObject({ status: "SETTLED", charged: 750 });
    expect(l.committed).toBe(12_151);
  });

  it("reserves every tool-calling round separately and stops the turn when a later round does not fit", async () => {
    const org = await orgBySlug("nova-aesthetic-clinic");
    await withService((tx) => tx`update ai_configurations set daily_request_budget = 100000, max_output_tokens = 600 where organization_id = ${org}`);
    const mock = new MockAgentProvider();
    let sent = 0;
    // Each round reserves 5,700 (4,000 × 0.75 + 600 × 4.5). With 10,000 of the $0.025 cap already committed, two
    // rounds fit (21,400) and the third (27,100) is refused before it is sent.
    await withService((tx) => tx`insert into private.ai_spend_days (day, committed_micro_usd) values ((now() at time zone 'UTC')::date, 10000)`);
    const multiRound = {
      name: "openai" as const,
      model: MODEL,
      async respond(input: ProviderInput) {
        for (let round = 0; round < 3; round++) {
          await input.liveCall({ kind: "RESPONSE", model: MODEL, inputTokensUpperBound: INPUT_BOUND, maxOutputTokens: input.maxOutputTokens }, async () => {
            sent++;
            return { value: null, usage: null };
          });
        }
        return mock.respond(input);
      },
    };
    const r = await withService((tx) => runAgentTurn(tx, { orgId: org, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider: multiRound }));
    expect(sent).toBe(2);
    expect(r.outcome).toBe("BUDGET_EXCEEDED");
    expect(await chargedTodayMicro()).toBe(21_400);
  });
});
