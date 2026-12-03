/**
 * The operator's live spend-control check (scripts/live-spend-check.ts), run here with a fake provider: parallel
 * requests under a tiny cap — only those that fit are sent, the ledger matches the reported usage, and a provider
 * that reports more than the reservation is caught by the checks.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "@/lib/db";
import { runSpendCheck } from "../../scripts/live-spend-check";

afterAll(closeDb);

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("live spend-control check (fake provider)", () => {
  it("sends only the parallel requests that fit under the cap and reconciles the ledger with reported usage", async () => {
    let calls = 0;
    const probe = await runSpendCheck({ model: "gpt-5-mini", parallel: 1, capMicro: 1_000_000, maxOutputTokens: 256, call: async () => ({ inputTokens: 1, outputTokens: 1 }) });
    const r = await runSpendCheck({
      model: "gpt-5-mini", parallel: 10, capMicro: 3 * probe.perRequestBoundMicroUsd, maxOutputTokens: 256,
      call: async () => {
        calls++;
        await delay(50);
        return { inputTokens: 20, outputTokens: 40 };
      },
    });
    expect(r.expectedMaxSent).toBe(3);
    expect(r).toMatchObject({ sent: 3, refused: 7, failed: 0, statuses: { SETTLED: 3 }, reportedUsage: { inputTokens: 60, outputTokens: 120 }, ok: true });
    expect(calls).toBe(3); // refused requests never reached the provider
    expect(r.committedDeltaMicroUsd).toBe(r.ledgerChargedMicroUsd);
  });

  it("fails a check when the provider reports more than the reservation", async () => {
    const r = await runSpendCheck({ model: "gpt-5-mini", parallel: 2, capMicro: 1_000_000, maxOutputTokens: 256, call: async () => ({ inputTokens: 10_000, outputTokens: 256 }) });
    expect(r.checks["no request cost more than its reservation"]).toBe(false);
    expect(r.ok).toBe(false);
  });

  it("refuses an unpriced model before sending anything", async () => {
    let calls = 0;
    await expect(runSpendCheck({ model: "gpt-unpriced", parallel: 2, capMicro: 10_000, maxOutputTokens: 256, call: async () => (calls++, null) })).rejects.toThrow(/PRICING_ASSUMPTIONS/);
    expect(calls).toBe(0);
  });
});
