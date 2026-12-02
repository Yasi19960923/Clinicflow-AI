import "server-only";
import OpenAI from "openai";
import { env } from "@/lib/env";

let client: OpenAI | null = null;

/** Official OpenAI SDK client (server-only). Returns null when no key is configured. */
export function getOpenAI(): OpenAI | null {
  const e = env();
  if (!e.OPENAI_API_KEY) return null;
  client ??= new OpenAI({ apiKey: e.OPENAI_API_KEY, timeout: e.OPENAI_TIMEOUT_MS, maxRetries: 1 });
  return client;
}

/**
 * Pricing assumptions for ESTIMATED cost display only (micro-USD per 1M tokens).
 * Verify against current OpenAI pricing before relying on these numbers.
 */
export const PRICING_ASSUMPTIONS: Record<string, { inputPerMTokMicroUsd: number; outputPerMTokMicroUsd: number; asOf: string }> = {
  default: { inputPerMTokMicroUsd: 250_000, outputPerMTokMicroUsd: 2_000_000, asOf: "2026-12-02 (assumption — verify)" },
  "text-embedding-3-small": { inputPerMTokMicroUsd: 20_000, outputPerMTokMicroUsd: 0, asOf: "2026-12-02 (assumption — verify)" },
};

export function estimateCostMicroUsd(model: string, inputTokens: number, outputTokens: number) {
  const p = PRICING_ASSUMPTIONS[model] ?? PRICING_ASSUMPTIONS.default!;
  return {
    microUsd: Math.round((inputTokens * p.inputPerMTokMicroUsd + outputTokens * p.outputPerMTokMicroUsd) / 1_000_000),
    assumption: { model, ...p },
  };
}
