/**
 * Spend guard for LIVE eval runs (EVAL_PROVIDER=openai). Pure and unit-tested.
 * A live run must be confirmed explicitly and is capped in estimated USD; before each case the runner checks that the
 * most expensive case seen so far still fits under the cap, so the cap is not exceeded by a whole extra case.
 */
export const DEFAULT_EVAL_MAX_USD = 0.25;
export const HARD_EVAL_MAX_USD = 5;

export type LiveEvalSettings = { maxUsd: number; maxCases: number | null };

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

export class EvalBudget {
  private spentMicro = 0;
  private maxCaseMicro = 0;
  readonly capMicro: number;
  constructor(maxUsd: number) {
    this.capMicro = Math.round(maxUsd * 1_000_000);
  }
  record(caseMicroUsd: number) {
    this.spentMicro += caseMicroUsd;
    this.maxCaseMicro = Math.max(this.maxCaseMicro, caseMicroUsd);
  }
  /** True when another case (assumed as expensive as the most expensive so far) still fits under the cap. */
  canAffordNext(): boolean {
    return this.spentMicro + this.maxCaseMicro <= this.capMicro;
  }
  get spentUsd() {
    return this.spentMicro / 1_000_000;
  }
}
