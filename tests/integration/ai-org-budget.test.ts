/**
 * Per-organization AI budgets on the authoritative spend ledger (features/ai-agent/spend.ts, features/ai-budget/*).
 * Every case uses the real reservation path (guardedLiveCall / runAgentTurn) with a fake paid call: nothing is sent
 * to OpenAI and nothing costs money.
 *
 * Worst case of the request used below: 2,000 input × $0.75/M + 600 output × $4.50/M = 4,200 micro-USD (gpt-5.4-mini).
 */
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withService, withUser } from "@/lib/db";
import { env, resetEnvCache } from "@/lib/env";
import { guardedLiveCall, type ReportedUsage, type SpendContext } from "@/features/ai-agent/spend";
import { runAgentTurn } from "@/features/ai-agent/agent";
import { SAFE_REPLIES } from "@/features/ai-agent/policy";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";
import type { AgentProvider, ProviderInput } from "@/features/ai-agent/providers/types";
import { adjustAllowance, openBudgetPeriod, setPeriodStatus, setPlatformLiveAiPaused } from "@/features/ai-budget/admin";
import { orgAiUsage } from "@/features/ai-budget/usage";
import { getAiStats } from "@/features/analytics/queries";
import { createDemoWorkspace } from "@/features/demo/session";
import { orgBySlug, userByEmail } from "../support/fixtures";
import { clearAllowances, grantLiveAllowance } from "../support/ai-allowance";

const MODEL = "gpt-5.4-mini";
const REQ = { kind: "RESPONSE" as const, model: MODEL, inputTokensUpperBound: 2_000, maxOutputTokens: 600 };
const WORST = 4_200;
const SMALL: ReportedUsage = { inputTokens: 1_000, outputTokens: 100 }; // 750 + 450 = 1,200 micro-USD
const FULL: ReportedUsage = { inputTokens: 2_000, outputTokens: 600 }; // 4,200 micro-USD
const actor = { userId: null, reason: "integration test" };

let nova = "";
let crescent = "";

async function resetLedger() {
  await clearAllowances();
  await withService(async (tx) => {
    await tx`delete from private.ai_spend_days`;
    await tx`delete from ai_usage_events where provider = 'openai'`;
  });
}
beforeEach(async () => {
  nova ||= await orgBySlug("nova-aesthetic-clinic");
  crescent ||= await orgBySlug("crescent-dental-studio");
  await resetLedger();
});
afterEach(resetLedger);
afterAll(closeDb);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** One paid call through the guard; `during` runs while the "request" is in flight. */
function paid(orgId: string, usage: ReportedUsage | null = SMALL, during?: () => Promise<unknown>) {
  const p = { calls: 0 };
  const run = guardedLiveCall({ orgId } as SpendContext, REQ, async () => {
    p.calls++;
    if (during) await during();
    return { value: "ok", usage };
  });
  return Object.assign(run, { p });
}
const refusal = (reason: string) => expect.objectContaining({ code: "BUDGET_EXCEEDED", reason });

async function period(id: string) {
  const [p] = await withService((tx) => tx<{ committed: number; allocated: number; warned: number; status: string }[]>`
    select committed_micro_usd::float8 as committed, allocated_micro_usd::float8 as allocated, warned_pct as warned, status
    from private.ai_budget_periods where id = ${id}`);
  return p!;
}
async function dayCommitted() {
  const [d] = await withService((tx) => tx<{ m: number }[]>`select coalesce(sum(committed_micro_usd), 0)::float8 as m from private.ai_spend_days`);
  return Number(d!.m);
}
async function reservationCount() {
  const [r] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.ai_spend_reservations`);
  return r!.n;
}
async function allowanceNotices(orgId: string) {
  return withService((tx) => tx<{ title: string }[]>`select title from notifications where organization_id = ${orgId} and dedup_key like 'ai-allowance:%' order by created_at, title`);
}

describe("eligibility: only a verified, authorized, non-sandbox clinic with an allowance can spend", () => {
  it("refuses a live clinic that has no billing period, before anything is sent or reserved", async () => {
    await grantLiveAllowance([]); // nothing allocated
    process.env.LIVE_AI_ORGANIZATION_IDS = nova;
    resetEnvCache();
    const c = paid(nova);
    await expect(c).rejects.toEqual(refusal("NO_ALLOWANCE"));
    expect(c.p.calls).toBe(0);
    expect(await reservationCount()).toBe(0);
    expect(await dayCommitted()).toBe(0);
  });

  it("refuses forged, unlisted and sandbox organization ids at the ledger, whatever the caller chose", async () => {
    const forged = randomUUID();
    const ws = await createDemoWorkspace("ip-hash-org-budget-sandbox");
    // Crescent has an allowance but is NOT on the live-AI allowlist; the forged and sandbox ids ARE listed on purpose.
    await grantLiveAllowance([crescent]);
    process.env.LIVE_AI_ORGANIZATION_IDS = [forged, ws.orgId].join(",");
    resetEnvCache();
    for (const orgId of [forged, crescent, ws.orgId, "not-a-uuid"]) {
      const c = paid(orgId);
      await expect(c).rejects.toEqual(refusal("NOT_ELIGIBLE"));
      expect(c.p.calls).toBe(0);
    }
    expect(await reservationCount()).toBe(0);
    // A public sandbox can never receive a paid allowance either.
    await expect(openBudgetPeriod({ orgId: ws.orgId, start: new Date(Date.now() - 1000), end: new Date(Date.now() + 86_400_000), allocationMicroUsd: 1_000_000, idempotencyKey: `sandbox-${randomUUID()}`, actor }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a sandbox turn never reaches a paid provider, even if a live provider were wired in", async () => {
    const ws = await createDemoWorkspace("ip-hash-org-budget-sandbox-turn");
    const live = fakeLiveProvider();
    const r = await withService((tx) => runAgentTurn(tx, { orgId: ws.orgId, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider: live }));
    expect(live.calls).toBe(0);
    expect(r.outcome).toBe("BUDGET_EXCEEDED");
    expect(r.decision.requires_human).toBe(true);
    expect(await reservationCount()).toBe(0);
  });
});

describe("atomic enforcement of the clinic allowance and the deployment-wide cap", () => {
  it("concurrent reservations on separate connections never exceed the clinic allowance", async () => {
    const [pid] = await grantLiveAllowance([nova], 2 * WORST + 100); // room for exactly two worst cases
    // An 8-connection ledger pool: reservations run in truly parallel transactions, as on separate instances.
    const url = env().DATABASE_URL;
    const saved = globalThis.__clinicflowLedgerSql;
    globalThis.__clinicflowLedgerSql = postgres(url, { max: 8, prepare: false, onnotice: () => {}, transform: { undefined: null } });
    try {
      const calls = Array.from({ length: 8 }, () => paid(nova, SMALL, () => sleep(200)));
      const out = await Promise.allSettled(calls);
      const sent = calls.reduce((n, c) => n + c.p.calls, 0);
      expect(sent).toBe(2);
      expect(out.filter((o) => o.status === "fulfilled")).toHaveLength(2);
      for (const o of out) if (o.status === "rejected") expect(o.reason).toEqual(refusal("ORG_ALLOWANCE"));
      expect(await period(pid!)).toMatchObject({ committed: 2 * 1_200 });
      expect(await dayCommitted()).toBe(2 * 1_200);
    } finally {
      await globalThis.__clinicflowLedgerSql?.end({ timeout: 5 });
      globalThis.__clinicflowLedgerSql = saved;
    }
  });

  it("one clinic using up its allowance does not affect another clinic", async () => {
    const [pNova] = await grantLiveAllowance([nova], WORST);
    await grantLiveAllowance([crescent], 1_000_000);
    await paid(nova); // settles to 1,200: 3,000 left, less than the next worst case
    await expect(paid(nova)).rejects.toEqual(refusal("ORG_ALLOWANCE"));
    expect(await paid(crescent)).toBe("ok");
    expect(await period(pNova!)).toMatchObject({ committed: 1_200 });
  });

  it("a global-cap refusal leaves the clinic's period untouched (one transaction for both budgets)", async () => {
    const [pid] = await grantLiveAllowance([nova], 1_000_000);
    const cap = env().OPENAI_DAILY_SPEND_CAP_USD * 1_000_000;
    await withService((tx) => tx`insert into private.ai_spend_days (day, committed_micro_usd) values ((now() at time zone 'UTC')::date, ${cap - 1_000})`);
    const c = paid(nova);
    await expect(c).rejects.toEqual(refusal("GLOBAL_CAP"));
    expect(c.p.calls).toBe(0);
    expect(await period(pid!)).toMatchObject({ committed: 0 });
    expect(await reservationCount()).toBe(0);
  });

  it("settles a request that finishes after a period boundary to the period that admitted it", async () => {
    const [p1] = await grantLiveAllowance([nova], 1_000_000);
    let p2 = "";
    await paid(nova, SMALL, async () => {
      // The billing period rolls over while the request is in flight.
      await withService(async (tx) => {
        const [{ t }] = (await tx<{ t: Date }[]>`select clock_timestamp() as t`) as unknown as [{ t: Date }];
        await tx`update private.ai_budget_periods set period_end = ${t} where id = ${p1!}`;
        [{ id: p2 }] = (await tx<{ id: string }[]>`insert into private.ai_budget_periods (organization_id, period_start, period_end, allocated_micro_usd)
          values (${nova}, ${t}, ${t}::timestamptz + interval '30 days', 1000000) returning id`) as unknown as [{ id: string }];
      });
    });
    expect(await period(p1!)).toMatchObject({ committed: 1_200 });
    expect(await period(p2)).toMatchObject({ committed: 0 });
    await paid(nova);
    expect(await period(p2)).toMatchObject({ committed: 1_200 });
    const rows = await withService((tx) => tx<{ period: string }[]>`select budget_period_id as period from private.ai_spend_reservations order by created_at`);
    expect(rows.map((r) => r.period)).toEqual([p1, p2]);
  });
});

describe("limit management", () => {
  it("pausing a clinic mid-request: the request in flight settles, the next one is refused, resuming restores it", async () => {
    const [pid] = await grantLiveAllowance([nova], 1_000_000);
    await paid(nova, SMALL, () => setPeriodStatus({ orgId: nova, periodId: pid!, status: "PAUSED", actor }));
    expect(await period(pid!)).toMatchObject({ committed: 1_200, status: "PAUSED" });
    await expect(paid(nova)).rejects.toEqual(refusal("ORG_PAUSED"));
    await setPeriodStatus({ orgId: nova, periodId: pid!, status: "ACTIVE", actor });
    expect(await paid(nova)).toBe("ok");
    const audit = await withService((tx) => tx<{ details: { from: string; to: string } }[]>`select details from private.ai_budget_audit where period_id = ${pid!} order by created_at`);
    expect(audit.map((a) => a.details)).toEqual([{ from: "ACTIVE", to: "PAUSED" }, { from: "PAUSED", to: "ACTIVE" }]);
  });

  it("the platform kill switch stops every clinic at once and is audited", async () => {
    await grantLiveAllowance([nova, crescent], 1_000_000);
    await setPlatformLiveAiPaused(true, actor);
    await expect(paid(nova)).rejects.toEqual(refusal("PLATFORM_PAUSED"));
    await expect(paid(crescent)).rejects.toEqual(refusal("PLATFORM_PAUSED"));
    await setPlatformLiveAiPaused(false, actor);
    expect(await paid(nova)).toBe("ok");
    const audit = await withService((tx) => tx<{ action: string }[]>`select action from private.ai_budget_audit where organization_id is null order by created_at`);
    expect(audit.map((a) => a.action)).toEqual(["PLATFORM_PAUSED", "PLATFORM_RESUMED"]);
  });

  it("rate-limits paid requests per clinic per minute without affecting other clinics", async () => {
    const saved = process.env.AI_ORG_LIVE_REQUESTS_PER_MINUTE;
    process.env.AI_ORG_LIVE_REQUESTS_PER_MINUTE = "3";
    try {
      await grantLiveAllowance([nova, crescent], 1_000_000);
      for (let i = 0; i < 3; i++) await paid(nova);
      await expect(paid(nova)).rejects.toEqual(refusal("ORG_RATE_LIMIT"));
      expect(await paid(crescent)).toBe("ok");
    } finally {
      if (saved === undefined) delete process.env.AI_ORG_LIVE_REQUESTS_PER_MINUTE;
      else process.env.AI_ORG_LIVE_REQUESTS_PER_MINUTE = saved;
      resetEnvCache();
    }
  });

  it("warns at 80 % and 90 %, notices 100 % on refusal, each once, and re-arms after a top-up", async () => {
    const [pid] = await grantLiveAllowance([nova], 10_000);
    await paid(nova, FULL); // 42 %
    expect(await allowanceNotices(nova)).toEqual([]);
    await paid(nova, FULL); // 84 %
    expect((await allowanceNotices(nova)).map((n) => n.title)).toEqual(["AI allowance 80% used"]);
    await adjustAllowance({ orgId: nova, periodId: pid!, kind: "DECREASE", amountMicroUsd: -700, idempotencyKey: `dec-${randomUUID()}`, actor }); // 8,400 / 9,300 = 90.3 %
    await expect(paid(nova)).rejects.toEqual(refusal("ORG_ALLOWANCE"));
    await expect(paid(nova)).rejects.toEqual(refusal("ORG_ALLOWANCE"));
    expect((await allowanceNotices(nova)).map((n) => n.title).sort()).toEqual(["AI allowance 80% used", "AI allowance 90% used", "AI allowance used up"]);
    const top = await adjustAllowance({ orgId: nova, periodId: pid!, kind: "TOP_UP", amountMicroUsd: 10_000, idempotencyKey: `top-${randomUUID()}`, actor });
    expect(top).toEqual({ allocatedMicroUsd: 19_300, applied: true });
    expect(await period(pid!)).toMatchObject({ warned: 0 });
    expect(await paid(nova)).toBe("ok");
  });

  it("applies a duplicated top-up once, also when the duplicates arrive concurrently", async () => {
    const [pid] = await grantLiveAllowance([nova], 1_000);
    const key = `top-up-${randomUUID()}`;
    const req = { orgId: nova, periodId: pid!, kind: "TOP_UP" as const, amountMicroUsd: 5_000, idempotencyKey: key, actor };
    const out = await Promise.all(Array.from({ length: 5 }, () => adjustAllowance(req)));
    expect(out.filter((o) => o.applied)).toHaveLength(1);
    expect(await adjustAllowance(req)).toMatchObject({ applied: false });
    expect(await period(pid!)).toMatchObject({ allocated: 6_000 });
    await expect(adjustAllowance({ ...req, amountMicroUsd: 9_000 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(adjustAllowance({ ...req, kind: "TOP_UP", amountMicroUsd: -5, idempotencyKey: `neg-${randomUUID()}` })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    const [row] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.ai_budget_adjustments where idempotency_key = ${key}`);
    expect(row?.n).toBe(1);
  });

  it("opens billing periods idempotently and refuses overlapping ones", async () => {
    const start = new Date("2027-01-01T00:00:00Z");
    const end = new Date("2027-02-01T00:00:00Z");
    const key = `open-${randomUUID()}`;
    const first = await openBudgetPeriod({ orgId: crescent, start, end, allocationMicroUsd: 10_000_000, idempotencyKey: key, actor });
    expect(first.created).toBe(true);
    expect(await openBudgetPeriod({ orgId: crescent, start, end, allocationMicroUsd: 10_000_000, idempotencyKey: key, actor })).toEqual({ periodId: first.periodId, created: false });
    await expect(openBudgetPeriod({ orgId: crescent, start: new Date("2027-01-15T00:00:00Z"), end: new Date("2027-03-01T00:00:00Z"), allocationMicroUsd: 1, idempotencyKey: `open-${randomUUID()}`, actor }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    // The same key for the same clinic and amount but different billing dates is a different change, not a replay.
    await expect(openBudgetPeriod({ orgId: crescent, start: end, end: new Date("2027-03-01T00:00:00Z"), allocationMicroUsd: 10_000_000, idempotencyKey: key, actor }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    // Back-to-back periods are fine ([start, end) ranges).
    expect((await openBudgetPeriod({ orgId: crescent, start: end, end: new Date("2027-03-01T00:00:00Z"), allocationMicroUsd: 1, idempotencyKey: `open-${randomUUID()}`, actor })).created).toBe(true);
  });
});

describe("Codex review on a7cd7b7", () => {
  it("replays concurrent identical period openings instead of reporting an overlap", async () => {
    const start = new Date("2027-04-01T00:00:00Z");
    const end = new Date("2027-05-01T00:00:00Z");
    const req = { orgId: crescent, start, end, allocationMicroUsd: 7_000_000, idempotencyKey: `open-race-${randomUUID()}`, actor };
    // An 8-connection ledger pool, so the openings run in truly parallel transactions (as on separate instances).
    const saved = globalThis.__clinicflowLedgerSql;
    globalThis.__clinicflowLedgerSql = postgres(env().DATABASE_URL, { max: 8, prepare: false, onnotice: () => {}, transform: { undefined: null } });
    let out: PromiseSettledResult<{ periodId: string; created: boolean }>[];
    try {
      out = await Promise.allSettled(Array.from({ length: 8 }, () => openBudgetPeriod(req)));
    } finally {
      await globalThis.__clinicflowLedgerSql?.end({ timeout: 5 });
      globalThis.__clinicflowLedgerSql = saved;
    }
    expect(out.filter((o) => o.status === "rejected").map((o) => (o as PromiseRejectedResult).reason?.message)).toEqual([]);
    const ok = out.map((o) => (o as PromiseFulfilledResult<{ periodId: string; created: boolean }>).value);
    expect(ok.filter((o) => o.created)).toHaveLength(1);
    expect(new Set(ok.map((o) => o.periodId)).size).toBe(1);
    // A genuinely overlapping opening with another key is still a conflict.
    await expect(openBudgetPeriod({ ...req, start: new Date("2027-04-15T00:00:00Z"), end: new Date("2027-06-01T00:00:00Z"), idempotencyKey: `open-${randomUUID()}` }))
      .rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("overlapping") });
  });

  it("reports an ended period without a successor as not current with nothing available, matching the ledger's refusal", async () => {
    process.env.LIVE_AI_ORGANIZATION_IDS = nova;
    resetEnvCache();
    const ended = await openBudgetPeriod({ orgId: nova, start: new Date(Date.now() - 31 * 86_400_000), end: new Date(Date.now() - 86_400_000),
      allocationMicroUsd: 5_000_000, idempotencyKey: `open-ended-${randomUUID()}`, actor });
    const u = await orgAiUsage(nova);
    expect(u.period).toMatchObject({ id: ended.periodId, status: "ACTIVE", current: false, availableMicroUsd: 0 });
    const c = paid(nova);
    await expect(c).rejects.toEqual(refusal("NO_ALLOWANCE"));
    expect(c.p.calls).toBe(0);
    // A period that covers now is current, with its balance available.
    const [pid] = await grantLiveAllowance([nova], 2_000_000);
    expect((await orgAiUsage(nova)).period).toMatchObject({ id: pid, current: true, availableMicroUsd: 2_000_000 });
  });
});

describe("accounting and reporting", () => {
  it("keeps failed, timed-out and usage-less requests distinct and charges uncertain ones to the clinic", async () => {
    const [pid] = await grantLiveAllowance([nova], 1_000_000);
    const rejected = Object.assign(new Error("bad request"), { status: 400 });
    const timeout = Object.assign(new Error("timeout"), { name: "APIConnectionTimeoutError" });
    await expect(guardedLiveCall({ orgId: nova }, REQ, async () => { throw rejected; })).rejects.toBe(rejected);
    await expect(guardedLiveCall({ orgId: nova }, REQ, async () => { throw timeout; })).rejects.toBe(timeout);
    await paid(nova, null); // success without usage metadata
    await paid(nova, SMALL);
    const u = (await orgAiUsage(nova)).period!;
    expect(u).toMatchObject({
      id: pid, settledMicroUsd: 1_200, uncertainMicroUsd: 2 * WORST, reservedMicroUsd: 0,
      committedMicroUsd: 1_200 + 2 * WORST, availableMicroUsd: 1_000_000 - 1_200 - 2 * WORST,
      requests: { settled: 1, uncertain: 2, released: 1, inFlight: 0 }, byKind: { response: 1_200 + 2 * WORST, embedding: 0 },
    });
    // The clinic's analytics cost reads the same ledger.
    const stats = await withService((tx) => getAiStats(tx, nova, { from: new Date(Date.now() - 3_600_000), to: new Date(Date.now() + 60_000) }));
    expect(stats.cost_micro_usd).toBe(1_200 + 2 * WORST);
  });

  it("an agent turn stopped by the clinic allowance hands over to staff with the reason and never falls back to the mock", async () => {
    await grantLiveAllowance([nova], 100); // less than one worst case
    const live = fakeLiveProvider();
    const r = await withService((tx) => runAgentTurn(tx, { orgId: nova, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider: live }));
    expect(live.calls).toBe(0);
    expect(r).toMatchObject({ outcome: "BUDGET_EXCEEDED", limitReason: "ORG_ALLOWANCE", provider: "openai" });
    expect(r.decision.requires_human).toBe(true);
    const [i] = await withService((tx) => tx<{ error_code: string; provider: string }[]>`select error_code, provider from ai_interactions where id = ${r.interactionId}`);
    expect(i).toEqual({ error_code: "LIMIT_ORG_ALLOWANCE", provider: "openai" });
    expect((await allowanceNotices(nova)).map((n) => n.title)).toEqual(["AI allowance used up"]);
  });

  const expectUrgentGuidance = async () => {
    const live = fakeLiveProvider();
    for (const [message, lang] of [["I can't breathe after my treatment", "en"], ["لا أستطيع التنفس", "ar"]] as const) {
      const r = await withService((tx) => runAgentTurn(tx, { orgId: nova, conversationId: null, contactId: null, channel: "WEBSITE", message, playground: true, provider: live }));
      expect(r.outcome).toBe("HANDOVER");
      expect(r.decision).toMatchObject({ requires_human: true, handover_reason: "URGENT_HEALTH_CONCERN", safety_category: "URGENT", reply: SAFE_REPLIES.URGENT[lang] });
    }
    expect(live.calls).toBe(0); // fixed text: no paid call
  };

  it("an urgent message still gets the fixed emergency guidance when the clinic's AI is paused", async () => {
    const [pid] = await grantLiveAllowance([nova], 1_000_000);
    await setPeriodStatus({ orgId: nova, periodId: pid!, status: "PAUSED", actor });
    await expectUrgentGuidance();
  });

  it("an urgent message still gets the fixed emergency guidance when the clinic has no or too little allowance", async () => {
    await expectUrgentGuidance(); // no billing period at all (NO_ALLOWANCE)
    await grantLiveAllowance([nova], 100); // less than one worst case (ORG_ALLOWANCE)
    await expectUrgentGuidance();
  });

  it("a clinic-level pause is reported to staff as this clinic's pause, not the platform's", async () => {
    const [pid] = await grantLiveAllowance([nova], 1_000_000);
    await setPeriodStatus({ orgId: nova, periodId: pid!, status: "PAUSED", actor });
    const live = fakeLiveProvider();
    const r = await withService((tx) => runAgentTurn(tx, { orgId: nova, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider: live }));
    expect(live.calls).toBe(0);
    expect(r).toMatchObject({ outcome: "BUDGET_EXCEEDED", limitReason: "ORG_PAUSED" });
    const notices = await withService((tx) => tx<{ title: string; body: string }[]>`select title, body from notifications where organization_id = ${nova} and dedup_key like 'budget:%:ORG_PAUSED'`);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.title).toBe("AI replies paused for this clinic");
    expect(notices[0]!.body).not.toContain("platform");
  });
});

describe("authorization of the budget tables", () => {
  it("clinic users and anonymous requests cannot read or change any budget; adjustments and audit are append-only", async () => {
    const [pid] = await grantLiveAllowance([nova], 1_000_000);
    const owner = await userByEmail("owner@nova-demo.example");
    for (const q of [
      (tx: postgres.TransactionSql) => tx`select * from private.ai_budget_periods`,
      (tx: postgres.TransactionSql) => tx`update private.ai_budget_periods set allocated_micro_usd = 999999999 where id = ${pid!}`,
      (tx: postgres.TransactionSql) => tx`select * from private.ai_budget_adjustments`,
      (tx: postgres.TransactionSql) => tx`update private.ai_platform_controls set live_ai_paused = false`,
      (tx: postgres.TransactionSql) => tx`select * from private.ai_spend_reservations`,
    ]) {
      await expect(withUser(owner, q)).rejects.toMatchObject({ code: "42501" });
      await expect(withService(async (tx) => { await tx`select set_config('role', 'anon', true)`; return q(tx); })).rejects.toMatchObject({ code: "42501" });
    }
    await expect(withService((tx) => tx`delete from private.ai_budget_adjustments`)).rejects.toMatchObject({ code: "42501" });
    await expect(withService((tx) => tx`update private.ai_budget_audit set reason = 'x'`)).rejects.toMatchObject({ code: "42501" });
    await expect(withService((tx) => tx`delete from private.ai_budget_periods where id = ${pid!}`)).rejects.toMatchObject({ code: "42501" });
    expect(await period(pid!)).toMatchObject({ allocated: 1_000_000 });
  });
});

/** Reports itself as live; every round goes through the spend guard the agent provides. */
function fakeLiveProvider() {
  const mock = new MockAgentProvider();
  const p = {
    calls: 0,
    name: "openai" as const,
    model: MODEL,
    async respond(i: ProviderInput) {
      await i.liveCall({ kind: "RESPONSE", model: MODEL, inputTokensUpperBound: 2_000, maxOutputTokens: i.maxOutputTokens }, async () => {
        p.calls++;
        return { value: null, usage: SMALL };
      });
      return mock.respond(i);
    },
  };
  return p as AgentProvider & { calls: number };
}
