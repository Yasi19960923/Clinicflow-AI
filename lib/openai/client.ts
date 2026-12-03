import "server-only";
import OpenAI from "openai";
import { env } from "@/lib/env";

let client: OpenAI | null = null;

/**
 * Automatic SDK retries. Kept at 0: every attempt is a separate, possibly billed request, and the spend ledger
 * reserves `OPENAI_SDK_MAX_RETRIES + 1` attempts per call (features/ai-agent/spend.ts) — raising this value raises
 * every reservation accordingly, so a retry is never unreserved.
 */
export const OPENAI_SDK_MAX_RETRIES = 0;

/** Official SDK client (server-only). Returns null when no key is configured. */
export function getOpenAI(): OpenAI | null {
  const e = env();
  if (!e.OPENAI_API_KEY) return null;
  client ??= new OpenAI({ apiKey: e.OPENAI_API_KEY, timeout: e.OPENAI_TIMEOUT_MS, maxRetries: OPENAI_SDK_MAX_RETRIES });
  return client;
}

/** micro-USD per 1M tokens (standard tier, global endpoint). */
export type ModelPricing = {
  inputPerMTokMicroUsd: number;
  /** Recorded for reference only: reservations and settlements always use the uncached input rate (conservative). */
  cachedInputPerMTokMicroUsd: number | null;
  outputPerMTokMicroUsd: number;
  verifiedOn: string;
  sources: readonly string[];
};

const PRICING_PAGE = "https://developers.openai.com/api/docs/pricing";

/**
 * VERIFIED pricing registry for every model this deployment may call live. A model that is not listed (or is
 * deprecated, below) cannot be called live: the spend ledger cannot bound a request it cannot price (fail closed).
 * Re-verify against the official pages before changing a model, and record the date and sources here.
 * Future evaluation candidate (NOT enabled, NOT priced here): gpt-6.1-terra — OpenAI's recommended replacement for
 * gpt-5-mini per the deprecations page; add it only after verifying its price and passing the live evals.
 */
export const MODEL_PRICING: Readonly<Record<string, ModelPricing>> = {
  "gpt-5.4-mini": {
    inputPerMTokMicroUsd: 750_000, cachedInputPerMTokMicroUsd: 75_000, outputPerMTokMicroUsd: 4_500_000, verifiedOn: "2026-12-03",
    sources: ["https://developers.openai.com/api/docs/models/gpt-5.4-mini", PRICING_PAGE],
  },
  "text-embedding-3-small": {
    inputPerMTokMicroUsd: 20_000, cachedInputPerMTokMicroUsd: null, outputPerMTokMicroUsd: 0, verifiedOn: "2026-12-03",
    sources: ["https://developers.openai.com/api/docs/models/text-embedding-3-small", PRICING_PAGE],
  },
};

/** Deprecated models are refused for live calls even if someone adds them to the registry. */
export const DEPRECATED_MODELS: Readonly<Record<string, { shutdownOn: string; source: string }>> = {
  "gpt-5-mini": { shutdownOn: "2026-12-11", source: "https://developers.openai.com/api/docs/deprecations" },
  "gpt-5-mini-2025-08-07": { shutdownOn: "2026-12-11", source: "https://developers.openai.com/api/docs/deprecations" },
};

export type ModelStatus = "PRICED" | "DEPRECATED" | "UNPRICED";

export function modelStatus(model: string): ModelStatus {
  if (Object.hasOwn(DEPRECATED_MODELS, model)) return "DEPRECATED";
  return pricingFor(model) ? "PRICED" : "UNPRICED";
}

/** The verified pricing for a model, or null when it is deprecated, not explicitly listed, or not a valid price. */
export function pricingFor(model: string): ModelPricing | null {
  if (Object.hasOwn(DEPRECATED_MODELS, model)) return null;
  const p = Object.hasOwn(MODEL_PRICING, model) ? MODEL_PRICING[model] : undefined;
  if (!p) return null;
  const valid = (n: number) => Number.isFinite(n) && n >= 0;
  return valid(p.inputPerMTokMicroUsd) && valid(p.outputPerMTokMicroUsd) ? p : null;
}

type Rates = Pick<ModelPricing, "inputPerMTokMicroUsd" | "outputPerMTokMicroUsd">;

/**
 * Cost in micro-USD, rounded UP (never under-counts). Input tokens are charged at the UNCACHED rate (cached tokens
 * are part of input_tokens); output tokens include reasoning tokens (OpenAI reports reasoning as a subset of
 * output_tokens), so they are counted once.
 */
export function costMicroUsd(p: Rates, inputTokens: number, outputTokens: number): number {
  return Math.ceil((inputTokens * p.inputPerMTokMicroUsd + outputTokens * p.outputPerMTokMicroUsd) / 1_000_000);
}

/** Estimated cost for ai_usage_events (display/analytics). Unpriced models are recorded at 0 with a note. */
export function estimateCostMicroUsd(model: string, inputTokens: number, outputTokens: number) {
  const p = pricingFor(model);
  if (!p) return { microUsd: 0, assumption: { model, note: `No verified pricing for this model (${modelStatus(model)})` } };
  return { microUsd: costMicroUsd(p, inputTokens, outputTokens), assumption: { model, inputPerMTokMicroUsd: p.inputPerMTokMicroUsd, outputPerMTokMicroUsd: p.outputPerMTokMicroUsd, verifiedOn: p.verifiedOn, rate: "uncached input" } };
}
