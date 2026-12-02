import { describe, expect, it } from "vitest";
import { csvSafeCell, toCsv } from "@/lib/validations/csv";
import { findDuplicates, normalizeEmail, normalizePhone } from "@/features/contacts/phone";
import { backoffMs, isRetryable } from "@/lib/queue/backoff";
import { can, PERMISSIONS } from "@/lib/permissions";
import { chunkDocument, normalizeDocument } from "@/features/knowledge-base/chunking";
import { cosineSimilarity, mockEmbed, EMBEDDING_DIMENSIONS } from "@/features/knowledge-base/embeddings";
import { formatAed, formatPriceRange, safeDivide } from "@/lib/utils";
import { rangeFromPreset } from "@/features/analytics/queries";

describe("CSV export safety", () => {
  it("neutralizes spreadsheet formulas", () => {
    for (const v of ["=HYPERLINK(\"x\")", "+1", "-2+3", "@SUM(A1)"]) expect(csvSafeCell(v).startsWith("'") || csvSafeCell(v).startsWith("\"'")).toBe(true);
    expect(toCsv(["a"], [["x,\"y\""]])).toBe('a\r\n"x,""y"""');
  });
});

describe("phone / email normalization and duplicates", () => {
  it("normalizes UAE numbers to E.164", () => {
    expect(normalizePhone("050 123 4567")).toBe("+971501234567");
    expect(normalizePhone("971501234567")).toBe("+971501234567");
    expect(normalizePhone("not a phone")).toBeNull();
    expect(normalizeEmail(" Sara@Example.COM ")).toBe("sara@example.com");
  });
  it("flags exact vs possible duplicates without merging", () => {
    const d = findDuplicates({ fullName: "Sara Ali", phone: "0501234567", email: null }, [
      { id: "1", fullName: "S. Ali", phone: "+971501234567", email: null },
      { id: "2", fullName: "sara  ali", phone: null, email: null },
      { id: "3", fullName: "Other", phone: null, email: null },
    ]);
    expect(d).toEqual([{ id: "1", confidence: "EXACT", reasons: ["Same phone number"] }, { id: "2", confidence: "POSSIBLE", reasons: ["Same name"] }]);
  });
});

describe("retry backoff", () => {
  it("grows exponentially with bounded jitter and a cap", () => {
    expect(backoffMs(1, { random: () => 0.5 })).toBe(30_000);
    expect(backoffMs(3, { random: () => 0.5 })).toBe(120_000);
    expect(backoffMs(30, { random: () => 0.5 })).toBe(3_600_000);
    const j = backoffMs(2, { random: () => 1 });
    expect(j).toBeGreaterThan(60_000);
    expect(j).toBeLessThanOrEqual(72_000);
  });
  it("does not retry policy/validation failures", () => {
    expect(isRetryable("PROVIDER_TIMEOUT")).toBe(true);
    expect(isRetryable("OPTED_OUT")).toBe(false);
  });
});

describe("permission matrix", () => {
  it("enforces least privilege", () => {
    expect(can("VIEWER", "leads:write")).toBe(false);
    expect(can("MARKETER", "inbox:read")).toBe(false);
    expect(can("CLINICIAN", "handover:clinical")).toBe(true);
    expect(can("RECEPTIONIST", "integrations:manage")).toBe(false);
    expect(can(null, "leads:read")).toBe(false);
    expect(PERMISSIONS["demo:reset"]).toEqual(["OWNER"]);
  });
});

describe("knowledge chunking and mock embeddings", () => {
  it("strips HTML/control characters and chunks long text", () => {
    expect(normalizeDocument("<script>alert(1)</script>Hello\u0000")).toBe("alert(1)Hello");
    const chunks = chunkDocument(Array.from({ length: 20 }, (_, i) => `Paragraph ${i} ${"lorem ipsum ".repeat(10)}`).join("\n\n"));
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.length <= 1100)).toBe(true);
  });
  it("produces deterministic normalized vectors with lexical similarity", () => {
    const a = mockEmbed("opening hours friday"), b = mockEmbed("What are the opening hours on Friday?"), c = mockEmbed("laser hair removal price");
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(mockEmbed("opening hours friday")).toEqual(a);
    expect(cosineSimilarity(a, b)).toBeGreaterThan(cosineSimilarity(a, c));
  });
});

describe("money and metrics helpers", () => {
  it("formats AED from integer fils", () => {
    expect(formatAed(35000)).toContain("350");
    expect(formatPriceRange(null, null)).toBe("Price not available");
  });
  it("handles empty denominators", () => {
    expect(safeDivide(1, 0)).toBeNull();
    expect(safeDivide(1, 4)).toBe(0.25);
  });
  it("builds Asia/Dubai date ranges", () => {
    const r = rangeFromPreset("today", new Date("2030-01-01T21:00:00Z")); // 01:00 on Jan 2 in Dubai
    expect(r.from.toISOString()).toBe("2030-01-01T20:00:00.000Z");
    expect(rangeFromPreset("custom", new Date(), { from: "2030-01-05", to: "2030-01-01" }).preset).toBe("30d"); // invalid custom falls back
  });
});
