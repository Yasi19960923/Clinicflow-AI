import "server-only";
import OpenAI from "openai";
import { env } from "@/lib/env";

let client: OpenAI | null = null;

/**
 * Official OpenAI SDK client (server-only). Returns null when no key is configured.
 * `maxRetries: 0`: every paid request is admitted by exactly one spend reservation (features/ai-agent/spend.ts);
 * an automatic SDK retry would be a second, unreserved, possibly billed request.
 */
export function getOpenAI(): OpenAI | null {
  const e = env();
  if (!e.OPENAI_API_KEY) return null;
  client ??= new OpenAI({ apiKey: e.OPENAI_API_KEY, timeout: e.OPENAI_TIMEOUT_MS, maxRetries: 0 });
  return client;
}

export type ModelPricing = { inputPerMTokMicroUsd: number; outputPerMTokMicroUsd: number; asOf: string };

/**
 * Pricing ASSUMPTIONS (micro-USD per 1M tokens) for the models this deployment may call live. Verify against current
 * OpenAI pricing before relying on them. Live calls to a model that is not listed here are refused (fail closed):
 * the spend ledger cannot bound the cost of a request it cannot price.
 */
export const PRICING_ASSUMPTIONS: Readonly<Record<string, ModelPricing>> = {
  "gpt-5-mini": { inputPerMTokMicroUsd: 250_000, outputPerMTokMicroUsd: 2_000_000, asOf: "2026-12-02 (assumption — verify)" },
  "text-embedding-3-small": { inputPerMTokMicroUsd: 20_000, outputPerMTokMicroUsd: 0, asOf: "2026-12-02 (assumption — verify)" },
};

/** The pricing assumption for a model, or null when it is not explicitly listed or not a valid price. */
export function pricingFor(model: string): ModelPricing | null {
  const p = Object.hasOwn(PRICING_ASSUMPTIONS, model) ? PRICING_ASSUMPTIONS[model] : undefined;
  if (!p) return null;
  const valid = (n: number) => Number.isFinite(n) && n >= 0;
  return valid(p.inputPerMTokMicroUsd) && valid(p.outputPerMTokMicroUsd) ? p : null;
}

/** Cost in micro-USD, rounded UP (never under-counts). */
export function costMicroUsd(p: ModelPricing, inputTokens: number, outputTokens: number): number {
  return Math.ceil((inputTokens * p.inputPerMTokMicroUsd + outputTokens * p.outputPerMTokMicroUsd) / 1_000_000);
}

/** Estimated cost for ai_usage_events (display/analytics). Unpriced models are recorded at 0 with a note. */
export function estimateCostMicroUsd(model: string, inputTokens: number, outputTokens: number) {
  const p = pricingFor(model);
  if (!p) return { microUsd: 0, assumption: { model, note: "No pricing assumption for this model" } };
  return { microUsd: costMicroUsd(p, inputTokens, outputTokens), assumption: { model, ...p } };
}
