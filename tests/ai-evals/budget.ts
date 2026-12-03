/**
 * Spend guard for LIVE eval runs (EVAL_PROVIDER=openai). Pure and unit-tested (tests/unit/ai-budget.test.ts).
 *
 * A live run must be confirmed explicitly and is capped in estimated USD. Before EVERY case — the first included —
 * the runner computes a conservative upper bound on what that case can cost (`evalCaseUpperBound`) and reserves it;
 * a case whose bound does not fit in the remaining budget is rejected (not run). After the case, the reservation is
 * replaced by the case's actual charged cost from the spend ledger. If pricing is missing or a bound cannot be
 * computed, the run stops before sending anything more.
 */
export const DEFAULT_EVAL_MAX_USD = 1;
export const HARD_EVAL_MAX_USD = 5;

export type LiveEvalSettings = { maxUsd: number; maxCases: number | null };
export type Pricing = { inputPerMTokMicroUsd: number; outputPerMTokMicroUsd: number };

export function liveEvalSettings(e: Record<string, string | undefined>): { ok: true; settings: LiveEvalSettings } | { ok: false; error: string } {
  if (e.EVAL_LIVE_CONFIRM !== "yes") {
    return { ok: false, error: "Live evals call the OpenAI API and cost money. Re-run with EVAL_LIVE_CONFIRM=yes (and optionally EVAL_MAX_USD, EVAL_MAX_CASES). Synthetic data only." };
  }
  if (!e.OPENAI_API_KEY) return { ok: false, error: "OPENAI_API_KEY is not set (EVAL_PROVIDER=openai)." };
  const maxUsd = e.EVAL_MAX_USD === undefined ? DEFAULT_EVAL_MAX_USD : Number(e.EVAL_MAX_USD);
  if (!Number.isFinite(maxUsd) || maxUsd <= 0 || maxUsd > HARD_EVAL_MAX_USD) return { ok: false, error: `EVAL_MAX_USD must be > 0 and <= ${HARD_EVAL_MAX_USD}.` };
  let maxCases: number | null = null;
  if (e.EVAL_MAX_CASES !== undefined) {
    maxCases = Number(e.EVAL_MAX_CASES);
    if (!Number.isInteger(maxCases) || maxCases < 1) return { ok: false, error: "EVAL_MAX_CASES must be a positive integer." };
  }
  return { ok: true, settings: { maxUsd, maxCases } };
}

export type EvalCaseShape = {
  /** Upper bound on input tokens of the FIRST model request (instructions, tool + output schemas, message, margin). */
  firstRequestInputTokens: number;
  /** max_output_tokens of every model request (includes reasoning tokens). */
  maxOutputTokens: number;
  /** Maximum model requests in one turn (tool-calling rounds included). */
  maxRounds: number;
  /** Maximum tool calls whose results are sent back to the model in one turn (at most one per round). */
  maxToolCalls: number;
  /** Upper bound on input tokens added by one tool result (truncated tool output + framing). */
  toolResultInputTokens: number;
  /** Maximum paid query-embedding requests in one turn (search_knowledge_base calls). */
  maxEmbeddingRequests: number;
  /** Upper bound on input tokens of one query embedding. */
  embeddingInputTokens: number;
  /** HTTP attempts per paid request (automatic SDK retries + 1); every attempt may be billed. */
  attemptsPerRequest: number;
};

function priced(p: Pricing | null | undefined): p is Pricing {
  return Boolean(p) && Number.isFinite(p!.inputPerMTokMicroUsd) && Number.isFinite(p!.outputPerMTokMicroUsd) && p!.inputPerMTokMicroUsd >= 0 && p!.outputPerMTokMicroUsd >= 0;
}

const cost = (p: Pricing, input: number, output: number) => Math.ceil((input * p.inputPerMTokMicroUsd + output * p.outputPerMTokMicroUsd) / 1_000_000);

/**
 * Conservative worst-case cost of one eval case in micro-USD, or an error when it cannot be determined. Input is
 * priced at the uncached rate; max output tokens include reasoning tokens; every permitted SDK attempt is counted.
 * Round r (0-based) re-sends everything before it: its input is bounded by the first request, plus every earlier
 * round's output carried forward (counted twice: once as the items themselves, once as slack for item framing and
 * re-sent encrypted reasoning), plus the tool results returned so far (at most one per earlier round).
 */
export function evalCaseUpperBound(shape: EvalCaseShape, response: Pricing | null, embedding: Pricing | null): { ok: true; microUsd: number } | { ok: false; error: string } {
  if (!priced(response)) return { ok: false, error: "No pricing assumption for the response model." };
  if (shape.maxEmbeddingRequests > 0 && !priced(embedding)) return { ok: false, error: "No pricing assumption for the embedding model." };
  const nonNegInt = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!Object.values(shape).every(nonNegInt) || shape.firstRequestInputTokens === 0 || shape.maxRounds === 0 || shape.attemptsPerRequest < 1) return { ok: false, error: "Invalid eval cost shape." };
  let total = 0;
  for (let r = 0; r < shape.maxRounds; r++) {
    const toolResults = Math.min(r, shape.maxToolCalls);
    const input = shape.firstRequestInputTokens + r * 2 * shape.maxOutputTokens + toolResults * shape.toolResultInputTokens;
    total += cost(response, input, shape.maxOutputTokens);
  }
  if (shape.maxEmbeddingRequests > 0) total += shape.maxEmbeddingRequests * cost(embedding!, shape.embeddingInputTokens, 0);
  return { ok: true, microUsd: shape.attemptsPerRequest * Math.max(1, total) };
}

/** Sequential budget: reserve a case's upper bound before running it, then settle to its actual cost. */
export class EvalBudget {
  private spentMicro = 0;
  private reservedMicro = 0;
  readonly capMicro: number;
  constructor(maxUsd: number) {
    this.capMicro = Number.isFinite(maxUsd) && maxUsd > 0 ? Math.floor(maxUsd * 1_000_000) : 0;
  }
  /** True (and reserved) when a case bounded by `upperBoundMicro` fits in what remains. Throws on an invalid bound. */
  reserve(upperBoundMicro: number): boolean {
    if (!Number.isFinite(upperBoundMicro) || upperBoundMicro <= 0) throw new Error("Eval cost bound cannot be determined; stopping.");
    if (this.reservedMicro > 0) throw new Error("Previous eval case was not settled.");
    if (this.spentMicro + upperBoundMicro > this.capMicro) return false;
    this.reservedMicro = upperBoundMicro;
    return true;
  }
  /** Replace the reservation with the case's actual cost; an unknown actual keeps the full reservation. */
  settle(actualMicro: number | null): { exceededBound: boolean } {
    const known = actualMicro !== null && Number.isFinite(actualMicro) && actualMicro >= 0;
    const charge = known ? actualMicro : this.reservedMicro;
    const exceededBound = charge > this.reservedMicro;
    this.spentMicro += charge;
    this.reservedMicro = 0;
    return { exceededBound };
  }
  get remainingMicro() {
    return Math.max(0, this.capMicro - this.spentMicro - this.reservedMicro);
  }
  get spentUsd() {
    return this.spentMicro / 1_000_000;
  }
}
