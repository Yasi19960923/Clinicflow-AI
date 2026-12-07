/**
 * Pure rules for per-organization AI budgets (no I/O). Amounts are integer micro-USD; nothing here uses floating
 * point for a balance.
 */

export const MICRO_PER_USD = 1_000_000;

/**
 * Parse a USD amount written as a decimal string ("5", "12.5", "0.000001") into integer micro-USD, without floating
 * point. Returns null for anything else (negative, more than 6 decimals, exponent notation, beyond $1,000,000).
 */
export function parseUsdToMicro(input: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,6}))?$/.exec(input.trim());
  if (!m) return null;
  const micro = Number(m[1]) * MICRO_PER_USD + Number((m[2] ?? "").padEnd(6, "0") || "0");
  return Number.isSafeInteger(micro) && micro <= 1_000_000 * MICRO_PER_USD ? micro : null;
}

/** "$1.234567"-style display of micro-USD; integer arithmetic only. */
export function formatMicroUsd(micro: number, decimals: 2 | 4 | 6 = 2): string {
  const sign = micro < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(micro));
  const whole = Math.floor(abs / MICRO_PER_USD);
  const frac = String(abs % MICRO_PER_USD).padStart(6, "0").slice(0, decimals);
  return `${sign}$${whole}.${frac}`;
}

export type UsageLevel = 0 | 80 | 90 | 100;
export const WARNING_LEVELS = [80, 90] as const;

/**
 * Usage level of a period: the highest threshold that committed spend has reached. A period with no allocation is
 * at 100 (nothing can be admitted).
 */
export function usageLevel(committedMicroUsd: number, allocatedMicroUsd: number): UsageLevel {
  if (!(allocatedMicroUsd > 0)) return 100;
  // committed / allocated >= p / 100  <=>  committed * 100 >= p * allocated (integers; no rounding error)
  if (committedMicroUsd * 100 >= 100 * allocatedMicroUsd) return 100;
  if (committedMicroUsd * 100 >= 90 * allocatedMicroUsd) return 90;
  if (committedMicroUsd * 100 >= 80 * allocatedMicroUsd) return 80;
  return 0;
}

/** Whole percent used, rounded DOWN and clamped to 0..100 (display only). */
export function usedPercent(committedMicroUsd: number, allocatedMicroUsd: number): number {
  if (!(allocatedMicroUsd > 0)) return 100;
  return Math.max(0, Math.min(100, Math.floor((committedMicroUsd * 100) / allocatedMicroUsd)));
}

/**
 * Why a paid request was refused before anything was sent. Every refusal hands the conversation to staff; none of
 * them falls back to the mock provider in a live organization.
 */
export type SpendRefusalReason =
  | "GLOBAL_CAP" // deployment-wide daily cap (OPENAI_DAILY_SPEND_CAP_USD) reached
  | "PLATFORM_PAUSED" // platform emergency switch (private.ai_platform_controls)
  | "NOT_ELIGIBLE" // unknown organization, public demo sandbox, or not authorized for live AI
  | "NO_ALLOWANCE" // no ACTIVE or PAUSED billing period covers now
  | "ORG_PAUSED" // AI paused for this organization's current period
  | "ORG_ALLOWANCE" // this organization's remaining allowance cannot cover the request's worst case
  | "ORG_RATE_LIMIT"; // too many paid requests from this organization in the last minute

/** Staff-facing explanation (never sent to a customer: customers get the standard "a team member will help" reply). */
export const REFUSAL_MESSAGES: Record<SpendRefusalReason, string> = {
  GLOBAL_CAP: "Automated AI replies are paused for today: the platform's daily AI safety limit has been reached. Conversations are routed to staff.",
  PLATFORM_PAUSED: "Automated AI replies are temporarily paused by the platform. Conversations are routed to staff.",
  NOT_ELIGIBLE: "Live AI is not enabled for this clinic.",
  NO_ALLOWANCE: "This clinic has no AI allowance for the current billing period. Conversations are routed to staff.",
  ORG_PAUSED: "AI replies are paused for this clinic. Conversations are routed to staff.",
  ORG_ALLOWANCE: "This clinic's AI allowance for the current billing period is used up. Conversations are routed to staff until it is renewed or increased.",
  ORG_RATE_LIMIT: "Too many AI requests in the last minute. This conversation is routed to staff; try again shortly.",
};
