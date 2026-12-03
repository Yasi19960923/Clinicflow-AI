import "server-only";
import { asSystem, withLedger, type Tx } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { log, errorCode } from "@/lib/observability/logger";
import { costMicroUsd, modelStatus, OPENAI_SDK_MAX_RETRIES, pricingFor, type ModelPricing } from "@/lib/openai/client";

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
 */

export type SpendKind = "RESPONSE" | "EMBEDDING";
export type ReportedUsage = { inputTokens: number; outputTokens: number };
export type LiveRequest = { kind: SpendKind; model: string; inputTokensUpperBound: number; maxOutputTokens: number };
export type SpendContext = { orgId: string | null; correlationId?: string | null };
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

const budgetExceeded = () => new AppError("BUDGET_EXCEEDED", "The daily AI spend limit for this deployment has been reached.");

/**
 * Atomically reserve `microUsd` against today's cap. Throws BUDGET_EXCEEDED when it does not fit; any database error
 * propagates (the caller must not send the request). Returns the reservation id.
 */
export async function reserveSpend(r: SpendContext & { kind: SpendKind; model: string; microUsd: number; capMicroUsd?: number; ttlMs?: number }): Promise<string> {
  const cap = r.capMicroUsd ?? capMicroUsd(env().OPENAI_DAILY_SPEND_CAP_USD);
  if (!(cap > 0) || !(r.microUsd > 0) || !Number.isSafeInteger(r.microUsd) || r.microUsd > cap) throw budgetExceeded();
  const ttlMs = r.ttlMs ?? env().OPENAI_TIMEOUT_MS + RESERVATION_GRACE_MS;
  return withLedger(async (tx) => {
    // Abandoned reservations (the process died mid-call) stay charged: their outcome is unknown.
    await tx`update private.ai_spend_reservations set status = 'EXPIRED', finished_at = now() where status = 'RESERVED' and expires_at < now()`;
    const [{ day } = { day: "" }] = await tx<{ day: string }[]>`select (now() at time zone 'UTC')::date::text as day`;
    await tx`insert into private.ai_spend_days (day) values (${day}::date) on conflict (day) do nothing`;
    // Atomic admission: concurrent updates of the day row serialize on its row lock and re-check the condition.
    const admitted = await tx`update private.ai_spend_days set committed_micro_usd = committed_micro_usd + ${r.microUsd}, updated_at = now()
      where day = ${day}::date and committed_micro_usd + ${r.microUsd} <= ${cap} returning day`;
    if (admitted.length === 0) throw budgetExceeded();
    const [row] = await tx<{ id: string }[]>`insert into private.ai_spend_reservations
        (day, organization_id, kind, model, reserved_micro_usd, charged_micro_usd, status, correlation_id, expires_at)
      values (${day}::date, ${r.orgId}, ${r.kind}, ${r.model}, ${r.microUsd}, ${r.microUsd}, 'RESERVED', ${uuidOrNull(r.correlationId)}::uuid,
        now() + ${ttlMs} * interval '1 millisecond')
      returning id`;
    return row!.id;
  });
}

/** Re-charge an open (or expired) reservation to `chargeMicroUsd` and close it with `status`. Idempotent. */
async function finishReservation(id: string, status: "SETTLED" | "RELEASED" | "UNCERTAIN", chargeMicroUsd: number | null, usage: ReportedUsage | null) {
  await withLedger(async (tx) => {
    const [r] = await tx<{ day: string; charged: number; reserved: number }[]>`
      select day::text as day, charged_micro_usd::float8 as charged, reserved_micro_usd::float8 as reserved
      from private.ai_spend_reservations where id = ${id} and status in ('RESERVED','EXPIRED') for update`;
    if (!r) return;
    const charge = chargeMicroUsd ?? r.reserved;
    if (charge > r.reserved) log.warn("ai.spend_bound_exceeded", { reservedMicroUsd: r.reserved, actualMicroUsd: charge });
    await tx`update private.ai_spend_days set committed_micro_usd = greatest(0, committed_micro_usd + ${charge - r.charged}), updated_at = now() where day = ${r.day}::date`;
    await tx`update private.ai_spend_reservations set status = ${status}, charged_micro_usd = ${charge}, input_tokens = ${usage?.inputTokens ?? null},
      output_tokens = ${usage?.outputTokens ?? null}, finished_at = now() where id = ${id}`;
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

/** Fast pre-check (no reservation): today's committed spend already reached the cap. Reads committed rows only. */
export async function liveSpendCapReached(tx: Tx): Promise<boolean> {
  const [row] = await asSystem(tx, () => tx<{ micro: number }[]>`
    select coalesce(max(committed_micro_usd), 0)::float8 as micro from private.ai_spend_days where day = (now() at time zone 'UTC')::date`);
  return spendCapReached(Number(row?.micro ?? 0), env().OPENAI_DAILY_SPEND_CAP_USD);
}
