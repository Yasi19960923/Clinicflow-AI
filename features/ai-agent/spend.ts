import "server-only";
import { asSystem, withLedger, type Tx } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { log, errorCode } from "@/lib/observability/logger";
import { costMicroUsd, modelStatus, OPENAI_SDK_MAX_RETRIES, pricingFor, type ModelPricing } from "@/lib/openai/client";
import { isLiveAiOrganization } from "@/features/ai-agent/live-access";
import { REFUSAL_MESSAGES, usageLevel, usedPercent, type SpendRefusalReason } from "@/features/ai-budget/rules";

/**
 * Deployment-wide daily spend cap for LIVE OpenAI calls (OPENAI_DAILY_SPEND_CAP_USD; all organizations together;
 * UTC day), enforced with atomic reservations in private.ai_spend_days / private.ai_spend_reservations.
 *
 * Every paid request — each agent response round (including tool-calling rounds), every query or indexing
 * embedding, background jobs and live evals — goes through `guardedLiveCall`:
 *  1. Price it: a model without verified pricing (MODEL_PRICING) or a deprecated model is refused (fail closed).
 *  2. Reserve its worst-case cost — input-token upper bound at the UNCACHED input rate + max output tokens (which
 *     include reasoning tokens), times every permitted SDK attempt — in a short, independently committed
 *     transaction. The conditional UPDATE keeps committed spend <= cap, so concurrent requests on any number of
 *     instances cannot be admitted beyond the cap together. A ledger error refuses the request (fail closed).
 *  3. Send the request. Only then:
 *     - success with reported usage → settle to the actual cost (the unused part of the reservation is released);
 *     - success without usage → keep the full reservation (UNCERTAIN);
 *     - provider rejected it with a 4xx (not a timeout) → nothing was billed → release (RELEASED);
 *     - timeout / network / 5xx / unknown → it may have been billed → keep the full reservation (UNCERTAIN);
 *     - the process dies mid-call → the reservation expires and stays charged (EXPIRED).
 *
 * Guarantee: spend recorded for the day never exceeds the cap as long as each request's billed usage stays within
 * its declared upper bound under the verified pricing in lib/openai/client.ts. If a provider ever reports more
 * than the bound, the actual amount is recorded (and logged), and further requests are refused once the cap is hit.
 * A cap of 0 blocks every live call. The mock providers never cost money and never touch the ledger.
 *
 * Per-organization budgets (private.ai_budget_periods, features/ai-budget/*). A request made for an organization is
 * admitted only if, in ONE ledger transaction:
 *  a. the platform emergency switch (private.ai_platform_controls) is off;
 *  b. the organization exists, is not archived, is not a public demo sandbox, and is on LIVE_AI_ORGANIZATION_IDS —
 *     re-checked here, independently of the caller's provider choice, so a forged or wrong organization id is
 *     refused before anything is sent;
 *  c. an ACTIVE billing period of that organization covers now() and its remaining allowance covers the worst case
 *     (conditional UPDATE; the row lock serializes that organization's concurrent reservations);
 *  d. the organization has made fewer than AI_ORG_LIVE_REQUESTS_PER_MINUTE paid requests in the last minute;
 *  e. the deployment-wide day row admits it (step 2 above).
 * Any refusal rolls back the whole transaction, so neither budget is charged. Settlement re-charges the period
 * recorded on the reservation (never "the current period"), so a request that finishes after a period boundary is
 * charged to the period that admitted it. Lock order is always reservation row → period row → day row.
 * Usage warnings (80 % and 90 %, then 100 %) are in-app notifications to the clinic's OWNER and ADMIN roles.
 * Requests without an organization are operator checks only (scripts/live-spend-check.ts); they count against the
 * deployment-wide cap.
 */

export type SpendKind = "RESPONSE" | "EMBEDDING";
export type ReportedUsage = { inputTokens: number; outputTokens: number };
export type LiveRequest = { kind: SpendKind; model: string; inputTokensUpperBound: number; maxOutputTokens: number };
/**
 * Who pays for a request. Product code always names a verified organization. `operatorCheck` is reserved for the
 * operator's own spend-check script, which is charged to the deployment-wide cap only.
 */
export type SpendContext = { orgId: string; correlationId?: string | null } | { orgId: null; operatorCheck: true; correlationId?: string | null };
/** Runs ONE paid provider request under a committed reservation; `call` returns the value plus reported usage. */
export type LiveCallGuard = <T>(req: LiveRequest, call: () => Promise<{ value: T; usage: ReportedUsage | null }>) => Promise<T>;

const RESERVATION_GRACE_MS = 60_000;

export function capMicroUsd(capUsd: number): number {
  return capUsd > 0 && Number.isFinite(capUsd) ? Math.floor(capUsd * 1_000_000) : 0;
}

/** Pure: true when nothing more may be admitted (also for a 0 / invalid cap). */
export function spendCapReached(committedMicroUsd: number, capUsd: number): boolean {
  const cap = capMicroUsd(capUsd);
  return cap <= 0 || !Number.isFinite(committedMicroUsd) || committedMicroUsd >= cap;
}

/**
 * Upper bound on billed input tokens for a request whose JSON body is `body`.
 * Assumption (documented in docs/deployment.md, "AI spend controls"): OpenAI's byte-level BPE tokenizers emit at least one UTF-8 byte per
 * token, so tokens <= bytes of the serialized request (instructions, tools, schema and all input items); JSON syntax
 * bytes cover per-message framing tokens. Prior output tokens of the same turn are added again for carried-forward
 * reasoning items, plus a fixed margin.
 */
export function inputTokenUpperBound(body: unknown, priorOutputTokens = 0): number {
  return Buffer.byteLength(JSON.stringify(body), "utf8") + Math.max(0, priorOutputTokens) + 256;
}

/** Upper bound on embedding input tokens: bytes of every input plus per-input framing. */
export function embeddingInputUpperBound(texts: string[]): number {
  return texts.reduce((n, t) => n + Buffer.byteLength(t, "utf8") + 8, 0);
}

/**
 * Worst-case cost of a call, or an error when it cannot be priced or bounded (fail closed). `attempts` is the number
 * of HTTP attempts the SDK may make for one call (automatic retries + 1); each attempt may be billed.
 */
export function maxRequestCostMicroUsd(req: LiveRequest, attempts = OPENAI_SDK_MAX_RETRIES + 1): { ok: true; microUsd: number; pricing: ModelPricing } | { ok: false; reason: "MODEL_DEPRECATED" | "NO_PRICING" | "INVALID_BOUND" } {
  const status = modelStatus(req.model);
  if (status === "DEPRECATED") return { ok: false, reason: "MODEL_DEPRECATED" };
  const pricing = pricingFor(req.model);
  if (!pricing) return { ok: false, reason: "NO_PRICING" };
  if (!Number.isSafeInteger(attempts) || attempts < 1) return { ok: false, reason: "INVALID_BOUND" };
  const intOk = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!intOk(req.inputTokensUpperBound) || req.inputTokensUpperBound === 0 || !intOk(req.maxOutputTokens)) return { ok: false, reason: "INVALID_BOUND" };
  if (req.kind === "EMBEDDING" && req.maxOutputTokens !== 0) return { ok: false, reason: "INVALID_BOUND" };
  const microUsd = attempts * Math.max(1, costMicroUsd(pricing, req.inputTokensUpperBound, req.maxOutputTokens));
  return { ok: true, microUsd, pricing };
}

/**
 * Usage OpenAI reported for one Responses API call. `output_tokens` already includes reasoning tokens
 * (`output_tokens_details.reasoning_tokens` is a subset), and `input_tokens` includes cached tokens — so neither detail
 * is added again. Returns null for a missing or malformed report (the reservation then stays charged).
 */
export function responseUsage(u: { input_tokens?: unknown; output_tokens?: unknown } | null | undefined): ReportedUsage | null {
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return u && ok(u.input_tokens) && ok(u.output_tokens) ? { inputTokens: u.input_tokens, outputTokens: u.output_tokens } : null;
}

/** Whether a failed request was definitively rejected by the provider before any billable work (HTTP 4xx except 408). */
export function definitelyNotBilled(err: unknown): boolean {
  const status = typeof err === "object" && err !== null && "status" in err ? (err as { status: unknown }).status : undefined;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: string | null | undefined) => (v && UUID.test(v) ? v : null);

/** A paid request refused before anything was sent (code BUDGET_EXCEEDED: the caller hands the turn to staff). */
export class SpendRefusal extends AppError {
  constructor(readonly reason: SpendRefusalReason, readonly periodId: string | null = null) {
    super("BUDGET_EXCEEDED", REFUSAL_MESSAGES[reason], { reason });
  }
}

export function spendRefusalReason(err: unknown): SpendRefusalReason | null {
  return err instanceof SpendRefusal ? err.reason : null;
}

const RATE_WINDOW_SECONDS = 60;

/**
 * Re-checks, inside the ledger transaction, that an organization may spend at all (step b in the module comment).
 */
async function assertOrgEligible(tx: Tx, orgId: string) {
  if (!UUID.test(orgId) || !isLiveAiOrganization(orgId)) throw new SpendRefusal("NOT_ELIGIBLE");
  const [o] = await tx<{ is_demo: boolean; archived: boolean }[]>`
    select is_demo, archived_at is not null as archived from public.organizations where id = ${orgId}::uuid`;
  if (!o || o.is_demo || o.archived) throw new SpendRefusal("NOT_ELIGIBLE");
}

/** Why the conditional period UPDATE admitted nothing. */
async function diagnosePeriod(tx: Tx, orgId: string): Promise<SpendRefusal> {
  const [p] = await tx<{ id: string; status: string }[]>`
    select id, status from private.ai_budget_periods
    where organization_id = ${orgId}::uuid and period_start <= now() and period_end > now()`;
  if (!p || p.status === "CLOSED") return new SpendRefusal("NO_ALLOWANCE");
  if (p.status === "PAUSED") return new SpendRefusal("ORG_PAUSED", p.id);
  return new SpendRefusal("ORG_ALLOWANCE", p.id);
}

const LEVEL_TEXT: Record<80 | 90 | 100, { title: string; body: string }> = {
  80: { title: "AI allowance 80% used", body: "This clinic has used 80% of its AI allowance for the current billing period." },
  90: { title: "AI allowance 90% used", body: "This clinic has used 90% of its AI allowance for the current billing period. AI replies stop at 100% and conversations are then routed to staff." },
  100: { title: "AI allowance used up", body: "This clinic's AI allowance for the current billing period is used up. AI replies are paused and conversations are routed to staff until the allowance is renewed or increased." },
};

/**
 * Sends the next usage warning for a period whose row the caller has locked (or is about to update), once per
 * threshold and allocation. `atLeast` forces the 100 % notice when a request was refused for lack of allowance.
 */
export async function noteUsageLevel(tx: Tx, periodId: string, atLeast: 0 | 100 = 0) {
  const [p] = await tx<{ org: string; committed: number; allocated: number; warned: number }[]>`
    select organization_id as org, committed_micro_usd::float8 as committed, allocated_micro_usd::float8 as allocated, warned_pct as warned
    from private.ai_budget_periods where id = ${periodId}::uuid`;
  if (!p) return;
  const level = Math.max(usageLevel(p.committed, p.allocated), atLeast) as 0 | 80 | 90 | 100;
  if (level === 0 || level <= p.warned) return;
  await tx`update private.ai_budget_periods set warned_pct = ${level}, updated_at = now() where id = ${periodId}::uuid`;
  const text = LEVEL_TEXT[level];
  await tx`insert into public.notifications (organization_id, recipient_roles, category, title, body, link_path, dedup_key)
    values (${p.org}::uuid, ${["OWNER", "ADMIN"]}, 'AI_BUDGET_LIMIT', ${text.title}, ${text.body}, '/ai-agent',
      ${`ai-allowance:${periodId}:${p.allocated}:${level}`})
    on conflict do nothing`;
}

/**
 * Atomically reserve `microUsd` against the organization's current billing period AND today's deployment-wide cap,
 * in one transaction. Throws a SpendRefusal (code BUDGET_EXCEEDED) when either does not admit it; any database error
 * propagates (the caller must not send the request). Returns the reservation id.
 */
export async function reserveSpend(r: SpendContext & { kind: SpendKind; model: string; microUsd: number; capMicroUsd?: number; ttlMs?: number }): Promise<string> {
  const e = env();
  const cap = r.capMicroUsd ?? capMicroUsd(e.OPENAI_DAILY_SPEND_CAP_USD);
  if (!(cap > 0) || !(r.microUsd > 0) || !Number.isSafeInteger(r.microUsd) || r.microUsd > cap) throw new SpendRefusal("GLOBAL_CAP");
  const ttlMs = r.ttlMs ?? e.OPENAI_TIMEOUT_MS + RESERVATION_GRACE_MS;
  try {
    return await withLedger(async (tx) => {
      // Abandoned reservations (the process died mid-call) stay charged: their outcome is unknown.
      await tx`update private.ai_spend_reservations set status = 'EXPIRED', finished_at = now() where status = 'RESERVED' and expires_at < now()`;
      const [ctl] = await tx<{ paused: boolean }[]>`select live_ai_paused as paused from private.ai_platform_controls where id`;
      if (!ctl || ctl.paused) throw new SpendRefusal("PLATFORM_PAUSED"); // a missing control row fails closed

      let periodId: string | null = null;
      if (r.orgId !== null) {
        await assertOrgEligible(tx, r.orgId);
        // Atomic per-organization admission; the period row lock serializes this organization's reservations.
        const [p] = await tx<{ id: string }[]>`update private.ai_budget_periods
            set committed_micro_usd = committed_micro_usd + ${r.microUsd}, updated_at = now()
          where organization_id = ${r.orgId}::uuid and status = 'ACTIVE' and period_start <= now() and period_end > now()
            and committed_micro_usd + ${r.microUsd} <= allocated_micro_usd
          returning id`;
        if (!p) throw await diagnosePeriod(tx, r.orgId);
        periodId = p.id;
        // Counted under the period row lock, so concurrent requests of one organization cannot pass together.
        const [rate] = await tx<{ n: number }[]>`select count(*)::int as n from private.ai_spend_reservations
          where organization_id = ${r.orgId}::uuid and created_at > clock_timestamp() - ${RATE_WINDOW_SECONDS} * interval '1 second'`;
        if ((rate?.n ?? 0) >= e.AI_ORG_LIVE_REQUESTS_PER_MINUTE) throw new SpendRefusal("ORG_RATE_LIMIT", periodId);
      }

      const [{ day } = { day: "" }] = await tx<{ day: string }[]>`select (now() at time zone 'UTC')::date::text as day`;
      await tx`insert into private.ai_spend_days (day) values (${day}::date) on conflict (day) do nothing`;
      // Atomic admission: concurrent updates of the day row serialize on its row lock and re-check the condition.
      const admitted = await tx`update private.ai_spend_days set committed_micro_usd = committed_micro_usd + ${r.microUsd}, updated_at = now()
        where day = ${day}::date and committed_micro_usd + ${r.microUsd} <= ${cap} returning day`;
      if (admitted.length === 0) throw new SpendRefusal("GLOBAL_CAP"); // rolls back the period charge above too
      const [row] = await tx<{ id: string }[]>`insert into private.ai_spend_reservations
          (day, organization_id, budget_period_id, kind, model, reserved_micro_usd, charged_micro_usd, status, correlation_id, expires_at)
        values (${day}::date, ${r.orgId}, ${periodId}, ${r.kind}, ${r.model}, ${r.microUsd}, ${r.microUsd}, 'RESERVED', ${uuidOrNull(r.correlationId)}::uuid,
          now() + ${ttlMs} * interval '1 millisecond')
        returning id`;
      return row!.id;
    });
  } catch (err) {
    // The refusal rolled everything back; the "used up" notice is recorded on its own (best effort).
    if (err instanceof SpendRefusal && err.reason === "ORG_ALLOWANCE" && err.periodId) {
      const periodId = err.periodId;
      await withLedger((tx) => noteUsageLevel(tx, periodId, 100)).catch((e2) => log.warn("ai.allowance_notice_failed", { code: errorCode(e2) }));
    }
    throw err;
  }
}

/**
 * Re-charge an open (or expired) reservation to `chargeMicroUsd` and close it with `status`. Idempotent. The day and
 * the billing period are the ones recorded on the reservation, whatever the time is now.
 */
async function finishReservation(id: string, status: "SETTLED" | "RELEASED" | "UNCERTAIN", chargeMicroUsd: number | null, usage: ReportedUsage | null) {
  await withLedger(async (tx) => {
    const [r] = await tx<{ day: string; charged: number; reserved: number; period: string | null }[]>`
      select day::text as day, charged_micro_usd::float8 as charged, reserved_micro_usd::float8 as reserved, budget_period_id as period
      from private.ai_spend_reservations where id = ${id} and status in ('RESERVED','EXPIRED') for update`;
    if (!r) return;
    const charge = chargeMicroUsd ?? r.reserved;
    if (charge > r.reserved) log.warn("ai.spend_bound_exceeded", { reservedMicroUsd: r.reserved, actualMicroUsd: charge });
    const delta = charge - r.charged;
    if (r.period) {
      await tx`update private.ai_budget_periods set committed_micro_usd = greatest(0, committed_micro_usd + ${delta}), updated_at = now() where id = ${r.period}::uuid`;
    }
    await tx`update private.ai_spend_days set committed_micro_usd = greatest(0, committed_micro_usd + ${delta}), updated_at = now() where day = ${r.day}::date`;
    await tx`update private.ai_spend_reservations set status = ${status}, charged_micro_usd = ${charge}, input_tokens = ${usage?.inputTokens ?? null},
      output_tokens = ${usage?.outputTokens ?? null}, finished_at = now() where id = ${id}`;
    if (r.period) await noteUsageLevel(tx, r.period);
  });
}

export async function settleSpend(id: string, pricing: ModelPricing, usage: ReportedUsage | null) {
  const valid = usage && Number.isFinite(usage.inputTokens) && Number.isFinite(usage.outputTokens) && usage.inputTokens >= 0 && usage.outputTokens >= 0;
  if (!valid) return finishReservation(id, "UNCERTAIN", null, null);
  return finishReservation(id, "SETTLED", costMicroUsd(pricing, usage.inputTokens, usage.outputTokens), usage);
}

export async function failSpend(id: string, err: unknown) {
  return definitelyNotBilled(err) ? finishReservation(id, "RELEASED", 0, null) : finishReservation(id, "UNCERTAIN", null, null);
}

/** Reserve → call → reconcile. See the module comment. */
export async function guardedLiveCall<T>(ctx: SpendContext, req: LiveRequest, call: () => Promise<{ value: T; usage: ReportedUsage | null }>, opts: { capMicroUsd?: number } = {}): Promise<T> {
  const bound = maxRequestCostMicroUsd(req);
  if (!bound.ok) {
    log.error("ai.spend_unpriced", { model: req.model, reason: bound.reason });
    throw new AppError("UNAVAILABLE", bound.reason === "MODEL_DEPRECATED"
      ? `Live AI is unavailable: ${req.model} is deprecated. Configure a supported model with verified pricing.`
      : "Live AI is unavailable: the request cost cannot be bounded under the verified pricing.");
  }
  const id = await reserveSpend({ ...ctx, kind: req.kind, model: req.model, microUsd: bound.microUsd, capMicroUsd: opts.capMicroUsd });
  let out: { value: T; usage: ReportedUsage | null };
  try {
    out = await call();
  } catch (err) {
    // If reconciling fails too, the reservation simply stays charged (and later expires) — never under-counted.
    await failSpend(id, err).catch((e) => log.warn("ai.spend_reconcile_failed", { code: errorCode(e) }));
    throw err;
  }
  await settleSpend(id, bound.pricing, out.usage).catch((e) => log.warn("ai.spend_reconcile_failed", { code: errorCode(e) }));
  return out.value;
}

export function liveCallGuard(ctx: SpendContext): LiveCallGuard {
  return (req, call) => guardedLiveCall(ctx, req, call);
}

/**
 * Fast pre-check (no reservation) before a live turn: the reason a paid request would certainly be refused now, or
 * null. Reads committed rows only; each paid request is still admitted individually by `reserveSpend`.
 */
export async function liveSpendPrecheck(tx: Tx, orgId: string): Promise<SpendRefusalReason | null> {
  const [row] = await asSystem(tx, () => tx<{ day: number; paused: boolean | null; period_status: string | null; committed: number | null; allocated: number | null }[]>`
    select
      coalesce((select max(committed_micro_usd) from private.ai_spend_days where day = (now() at time zone 'UTC')::date), 0)::float8 as day,
      (select live_ai_paused from private.ai_platform_controls where id) as paused,
      p.status as period_status, p.committed_micro_usd::float8 as committed, p.allocated_micro_usd::float8 as allocated
    from (select 1) one
    left join private.ai_budget_periods p on p.organization_id = ${orgId}::uuid and p.period_start <= now() and p.period_end > now()`);
  if (!row || row.paused !== false) return "PLATFORM_PAUSED";
  if (spendCapReached(Number(row.day), env().OPENAI_DAILY_SPEND_CAP_USD)) return "GLOBAL_CAP";
  if (!row.period_status || row.period_status === "CLOSED") return "NO_ALLOWANCE";
  if (row.period_status === "PAUSED") return "ORG_PAUSED";
  if (usedPercent(Number(row.committed), Number(row.allocated)) >= 100) return "ORG_ALLOWANCE";
  return null;
}
