import { describe, expect, it } from "vitest";
import { definitelyNotBilled, embeddingInputUpperBound, inputTokenUpperBound, maxRequestCostMicroUsd, spendCapReached } from "@/features/ai-agent/spend";
import { truncateUtf8 } from "@/features/ai-agent/providers/openai";
import { costMicroUsd, estimateCostMicroUsd, pricingFor } from "@/lib/openai/client";
import { EvalBudget, evalCaseUpperBound, liveEvalSettings, type EvalCaseShape } from "../ai-evals/budget";

const GPT = { inputPerMTokMicroUsd: 250_000, outputPerMTokMicroUsd: 2_000_000 }; // matches the gpt-5-mini assumption
const EMB = { inputPerMTokMicroUsd: 20_000, outputPerMTokMicroUsd: 0 };

describe("deployment-wide live spend cap", () => {
  it("blocks at or above the cap and always when the cap is 0 or invalid", () => {
    expect(spendCapReached(0, 2)).toBe(false);
    expect(spendCapReached(1_999_999, 2)).toBe(false);
    expect(spendCapReached(2_000_000, 2)).toBe(true);
    expect(spendCapReached(0, 0)).toBe(true);
    expect(spendCapReached(0, Number.NaN)).toBe(true);
    expect(spendCapReached(Number.NaN, 2)).toBe(true);
  });
});

describe("pricing and request bounds fail closed", () => {
  it("prices only explicitly listed models", () => {
    expect(pricingFor("gpt-5-mini")).not.toBeNull();
    expect(pricingFor("text-embedding-3-small")).not.toBeNull();
    expect(pricingFor("gpt-unknown")).toBeNull();
    expect(pricingFor("default")).toBeNull();
    expect(pricingFor("__proto__")).toBeNull();
    expect(estimateCostMicroUsd("gpt-unknown", 1000, 1000).microUsd).toBe(0);
  });
  it("rounds costs up so they are never under-counted", () => {
    expect(costMicroUsd({ ...GPT, asOf: "" }, 1, 0)).toBe(1); // 0.25 → 1
    expect(costMicroUsd({ ...GPT, asOf: "" }, 4_000, 600)).toBe(2_200);
  });
  it("bounds a request by its input upper bound plus max output tokens", () => {
    expect(maxRequestCostMicroUsd({ kind: "RESPONSE", model: "gpt-5-mini", inputTokensUpperBound: 4_000, maxOutputTokens: 600 })).toMatchObject({ ok: true, microUsd: 2_200 });
    expect(maxRequestCostMicroUsd({ kind: "EMBEDDING", model: "text-embedding-3-small", inputTokensUpperBound: 100_000, maxOutputTokens: 0 })).toMatchObject({ ok: true, microUsd: 2_000 });
  });
  it("refuses unpriced models and invalid bounds", () => {
    expect(maxRequestCostMicroUsd({ kind: "RESPONSE", model: "gpt-unknown", inputTokensUpperBound: 10, maxOutputTokens: 10 })).toEqual({ ok: false, reason: "NO_PRICING" });
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(maxRequestCostMicroUsd({ kind: "RESPONSE", model: "gpt-5-mini", inputTokensUpperBound: bad, maxOutputTokens: 10 }).ok).toBe(false);
    }
    expect(maxRequestCostMicroUsd({ kind: "RESPONSE", model: "gpt-5-mini", inputTokensUpperBound: 10, maxOutputTokens: -5 }).ok).toBe(false);
    expect(maxRequestCostMicroUsd({ kind: "EMBEDDING", model: "text-embedding-3-small", inputTokensUpperBound: 10, maxOutputTokens: 5 }).ok).toBe(false);
  });
  it("input bounds count UTF-8 bytes (Arabic is 2 bytes per letter), carried output and a margin", () => {
    const en = inputTokenUpperBound({ input: "hello" });
    const ar = inputTokenUpperBound({ input: "مرحبا" });
    expect(ar - en).toBe(5); // 10 bytes vs 5
    expect(inputTokenUpperBound({ input: "hello" }, 600) - en).toBe(600);
    expect(embeddingInputUpperBound(["abc", "مرحبا"])).toBe(3 + 8 + 10 + 8);
  });
  it("truncates tool output by bytes without splitting a character", () => {
    const s = "م".repeat(5000); // 10,000 bytes
    const t = truncateUtf8(s, 8001);
    expect(Buffer.byteLength(t, "utf8")).toBeLessThanOrEqual(8001);
    expect(t).toBe("م".repeat(4000));
    expect(truncateUtf8("short", 8000)).toBe("short");
  });
  it("releases only requests the provider definitively rejected", () => {
    expect(definitelyNotBilled({ status: 400 })).toBe(true);
    expect(definitelyNotBilled({ status: 429 })).toBe(true);
    expect(definitelyNotBilled({ status: 408 })).toBe(false); // timeout: may have been processed
    expect(definitelyNotBilled({ status: 500 })).toBe(false);
    expect(definitelyNotBilled(new Error("Request timed out."))).toBe(false);
    expect(definitelyNotBilled(null)).toBe(false);
  });
});

describe("live eval gate", () => {
  it("requires explicit confirmation and a key", () => {
    expect(liveEvalSettings({}).ok).toBe(false);
    expect(liveEvalSettings({ EVAL_LIVE_CONFIRM: "yes" }).ok).toBe(false);
    expect(liveEvalSettings({ EVAL_LIVE_CONFIRM: "true", OPENAI_API_KEY: "sk-test" }).ok).toBe(false);
    const ok = liveEvalSettings({ EVAL_LIVE_CONFIRM: "yes", OPENAI_API_KEY: "sk-test" });
    expect(ok).toEqual({ ok: true, settings: { maxUsd: 0.25, maxCases: null } });
  });
  it("validates the USD cap and case limit", () => {
    const base = { EVAL_LIVE_CONFIRM: "yes", OPENAI_API_KEY: "sk-test" };
    expect(liveEvalSettings({ ...base, EVAL_MAX_USD: "0" }).ok).toBe(false);
    expect(liveEvalSettings({ ...base, EVAL_MAX_USD: "50" }).ok).toBe(false);
    expect(liveEvalSettings({ ...base, EVAL_MAX_USD: "abc" }).ok).toBe(false);
    expect(liveEvalSettings({ ...base, EVAL_MAX_CASES: "2.5" }).ok).toBe(false);
    expect(liveEvalSettings({ ...base, EVAL_MAX_USD: "1", EVAL_MAX_CASES: "10" })).toEqual({ ok: true, settings: { maxUsd: 1, maxCases: 10 } });
  });
});

describe("live eval budget reserves each case's upper bound before running it", () => {
  it("rejects the FIRST case when its bound alone exceeds the cap", () => {
    const b = new EvalBudget(0.01); // 10,000 micro-USD
    expect(b.reserve(12_000)).toBe(false);
    expect(b.spentUsd).toBe(0);
  });
  it("review example: after a $0.004 case, a case that may cost $0.007 is not admitted under a $0.01 cap", () => {
    const b = new EvalBudget(0.01);
    expect(b.reserve(5_000)).toBe(true);
    b.settle(4_000);
    expect(b.reserve(7_000)).toBe(false); // 4,000 + 7,000 > 10,000
    expect(b.reserve(6_000)).toBe(true); // a cheaper case still fits
    b.settle(6_000);
    expect(b.spentUsd).toBeCloseTo(0.01);
    expect(b.reserve(1)).toBe(false);
  });
  it("handles variable case costs without ever exceeding the cap", () => {
    const b = new EvalBudget(0.02);
    const bounds = [3_000, 9_000, 1_500, 12_000, 700, 4_000, 2_500, 8_000, 600];
    let spent = 0;
    for (const bound of bounds) {
      if (!b.reserve(bound)) continue;
      const actual = Math.floor(bound * 0.8);
      b.settle(actual);
      spent += actual;
      expect(spent).toBeLessThanOrEqual(20_000);
    }
    expect(b.spentUsd * 1e6).toBe(spent);
  });
  it("works with very small budgets", () => {
    const tiny = new EvalBudget(0.000001); // 1 micro-USD
    expect(tiny.capMicro).toBe(1);
    expect(tiny.reserve(2)).toBe(false);
    expect(tiny.reserve(1)).toBe(true);
    tiny.settle(1);
    expect(tiny.reserve(1)).toBe(false);
  });
  it("keeps the full reservation when the actual cost is unknown, and flags an actual above the bound", () => {
    const b = new EvalBudget(0.01);
    b.reserve(3_000);
    expect(b.settle(null)).toEqual({ exceededBound: false });
    expect(b.remainingMicro).toBe(7_000);
    b.reserve(1_000);
    expect(b.settle(1_200)).toEqual({ exceededBound: true });
  });
  it("stops (throws) when a bound cannot be determined", () => {
    const b = new EvalBudget(0.01);
    expect(() => b.reserve(Number.NaN)).toThrow();
    expect(() => b.reserve(0)).toThrow();
  });
});

describe("eval case upper bound", () => {
  const shape: EvalCaseShape = {
    firstRequestInputTokens: 6_000, maxOutputTokens: 600, maxRounds: 4, maxToolCalls: 4,
    toolResultInputTokens: 8_064, maxEmbeddingRequests: 4, embeddingInputTokens: 1_508,
  };
  it("includes input, max output, every tool-calling round and embedding requests", () => {
    const r = evalCaseUpperBound(shape, GPT, EMB);
    // round r input = 6,000 + r × 1,200 + r × 8,064; each round also pays 600 output tokens (1,200 micro-USD).
    const rounds = [0, 1, 2, 3].map((r) => Math.ceil(((6_000 + r * 1_200 + r * 8_064) * 250_000 + 600 * 2_000_000) / 1e6));
    const embeddings = 4 * Math.ceil((1_508 * 20_000) / 1e6);
    expect(r).toEqual({ ok: true, microUsd: rounds.reduce((a, b) => a + b, 0) + embeddings });
  });
  it("grows with more tool rounds and is never below a single request", () => {
    const one = evalCaseUpperBound({ ...shape, maxRounds: 1, maxToolCalls: 0, maxEmbeddingRequests: 0 }, GPT, null);
    const four = evalCaseUpperBound(shape, GPT, EMB);
    expect(one).toEqual({ ok: true, microUsd: Math.ceil((6_000 * 250_000 + 600 * 2_000_000) / 1e6) });
    expect(four.ok && one.ok && four.microUsd > 4 * one.microUsd).toBe(true);
  });
  it("cannot be computed without pricing or with an invalid shape", () => {
    expect(evalCaseUpperBound(shape, null, EMB).ok).toBe(false);
    expect(evalCaseUpperBound(shape, GPT, null).ok).toBe(false);
    expect(evalCaseUpperBound(shape, { inputPerMTokMicroUsd: Number.NaN, outputPerMTokMicroUsd: 1 }, EMB).ok).toBe(false);
    expect(evalCaseUpperBound({ ...shape, maxRounds: 0 }, GPT, EMB).ok).toBe(false);
    expect(evalCaseUpperBound({ ...shape, maxOutputTokens: -1 }, GPT, EMB).ok).toBe(false);
  });
});
