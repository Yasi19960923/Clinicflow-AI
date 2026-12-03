import { describe, expect, it } from "vitest";
import { spendCapReached } from "@/features/ai-agent/spend";
import { EvalBudget, liveEvalSettings } from "../ai-evals/budget";

describe("deployment-wide live spend cap", () => {
  it("blocks at or above the cap and always when the cap is 0", () => {
    expect(spendCapReached(0, 2)).toBe(false);
    expect(spendCapReached(1_999_999, 2)).toBe(false);
    expect(spendCapReached(2_000_000, 2)).toBe(true);
    expect(spendCapReached(0, 0)).toBe(true);
    expect(spendCapReached(0, Number.NaN)).toBe(true);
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
  it("stops before a case that would exceed the cap", () => {
    const b = new EvalBudget(0.01); // 10,000 micro-USD
    expect(b.canAffordNext()).toBe(true);
    b.record(4_000);
    expect(b.canAffordNext()).toBe(true); // 4,000 + 4,000 <= 10,000
    b.record(4_000);
    expect(b.canAffordNext()).toBe(false); // 8,000 + 4,000 > 10,000
    expect(b.spentUsd).toBeCloseTo(0.008);
  });
});
