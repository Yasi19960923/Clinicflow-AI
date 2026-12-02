/**
 * Explainable administrative engagement score (0–100).
 *
 * These are configurable DEMONSTRATION heuristics, not a validated predictive
 * model. Inputs are limited to administrative engagement signals. The score
 * never uses medical conditions, race, nationality, religion, disability,
 * gender or other sensitive characteristics, and never determines medical
 * priority or access to care.
 */
export const SCORING_RULES = {
  APPOINTMENT_REQUEST: { points: 30, label: "Appointment requested" },
  CONSULTATION_INTEREST: { points: 20, label: "Explicit consultation interest" },
  CONTACT_INFO_PROVIDED: { points: 15, label: "Valid contact information voluntarily provided" },
  SERVICE_INQUIRY: { points: 10, label: "Service inquiry" },
  FOLLOW_UP_RESPONSE: { points: 10, label: "Responded to follow-up" },
  REPEAT_ENGAGEMENT: { points: 10, label: "Repeat engagement" },
  CONTACT_PREFERENCE_CONFIRMED: { points: 5, label: "Contact preference confirmed" },
} as const;

export type ScoringRule = keyof typeof SCORING_RULES;
export const SCORING_RULE_KEYS = Object.keys(SCORING_RULES) as ScoringRule[];

export type ScoreBand = "LOW" | "MEDIUM" | "HIGH";

export function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Compute the score from the set of rules that have fired (each at most once). */
export function computeScore(fired: Iterable<ScoringRule>): number {
  const unique = new Set(fired);
  let total = 0;
  for (const rule of unique) total += SCORING_RULES[rule].points;
  return clampScore(total);
}

export function scoreBand(score: number): ScoreBand {
  if (score >= 70) return "HIGH";
  if (score >= 40) return "MEDIUM";
  return "LOW";
}

/** The effective score is the manual override when set, otherwise the computed score. */
export function effectiveScore(score: number, override: number | null | undefined): number {
  return override == null ? score : clampScore(override);
}

/** Map an AI-detected administrative intent to the scoring rules it can trigger. */
export function rulesForIntent(intent: string): ScoringRule[] {
  switch (intent) {
    case "appointment_booking":
      return ["APPOINTMENT_REQUEST", "CONSULTATION_INTEREST"];
    case "service_inquiry":
    case "price_inquiry":
      return ["SERVICE_INQUIRY"];
    default:
      return [];
  }
}
