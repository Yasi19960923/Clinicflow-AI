import { describe, expect, it } from "vitest";
import { computeScore, effectiveScore, rulesForIntent, scoreBand, SCORING_RULES } from "@/features/leads/scoring";

describe("lead scoring", () => {
  it("sums each fired rule once", () => {
    expect(computeScore(["APPOINTMENT_REQUEST", "APPOINTMENT_REQUEST", "SERVICE_INQUIRY"])).toBe(40);
  });
  it("caps at 100", () => {
    expect(computeScore(Object.keys(SCORING_RULES) as Array<keyof typeof SCORING_RULES>)).toBe(100);
  });
  it("classifies bands at boundaries", () => {
    expect(scoreBand(39)).toBe("LOW");
    expect(scoreBand(40)).toBe("MEDIUM");
    expect(scoreBand(69)).toBe("MEDIUM");
    expect(scoreBand(70)).toBe("HIGH");
  });
  it("manual override wins and is clamped", () => {
    expect(effectiveScore(50, null)).toBe(50);
    expect(effectiveScore(50, 120)).toBe(100);
  });
  it("only uses administrative engagement signals", () => {
    const labels = Object.values(SCORING_RULES).map((r) => r.label.toLowerCase()).join(" ");
    for (const forbidden of ["medical", "nationality", "religion", "gender", "race", "disability", "condition"]) expect(labels).not.toContain(forbidden);
  });
  it("maps booking intent to appointment rules", () => {
    expect(rulesForIntent("appointment_booking")).toEqual(["APPOINTMENT_REQUEST", "CONSULTATION_INTEREST"]);
    expect(rulesForIntent("clinical_question")).toEqual([]);
  });
});
