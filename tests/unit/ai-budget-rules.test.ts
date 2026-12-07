import { describe, expect, it } from "vitest";
import { formatMicroUsd, parseUsdToMicro, usageLevel, usedPercent } from "@/features/ai-budget/rules";

describe("AI budget money rules (integer micro-USD, no floating point)", () => {
  it("parses decimal USD strings exactly", () => {
    expect(parseUsdToMicro("10")).toBe(10_000_000);
    expect(parseUsdToMicro("0.1")).toBe(100_000);
    expect(parseUsdToMicro("35.000001")).toBe(35_000_001);
    expect(parseUsdToMicro(" 150.5 ")).toBe(150_500_000);
    expect(parseUsdToMicro("0.29")).toBe(290_000); // 0.29 * 1e6 in floating point is 289999.99999999994
  });

  it("rejects anything that is not a plain non-negative amount with at most 6 decimals", () => {
    for (const bad of ["", "-1", "1e3", "1.0000001", "abc", "1,000", "Infinity", "NaN", "10000000", ".5"]) expect(parseUsdToMicro(bad)).toBeNull();
  });

  it("formats micro-USD without floating-point drift", () => {
    expect(formatMicroUsd(290_000)).toBe("$0.29");
    expect(formatMicroUsd(1_234_567, 6)).toBe("$1.234567");
    expect(formatMicroUsd(-4_200, 4)).toBe("-$0.0042");
  });
});

describe("usage levels", () => {
  it("reports the highest threshold reached, exactly at the boundary", () => {
    expect(usageLevel(7_999, 10_000)).toBe(0);
    expect(usageLevel(8_000, 10_000)).toBe(80);
    expect(usageLevel(8_999, 10_000)).toBe(80);
    expect(usageLevel(9_000, 10_000)).toBe(90);
    expect(usageLevel(10_000, 10_000)).toBe(100);
    expect(usageLevel(12_000, 10_000)).toBe(100);
  });

  it("treats a period without allocation as used up", () => {
    expect(usageLevel(0, 0)).toBe(100);
    expect(usedPercent(0, 0)).toBe(100);
  });

  it("rounds the displayed percentage down and clamps it", () => {
    expect(usedPercent(9_999, 10_000)).toBe(99);
    expect(usedPercent(20_000, 10_000)).toBe(100);
    expect(usedPercent(0, 10_000)).toBe(0);
  });
});
