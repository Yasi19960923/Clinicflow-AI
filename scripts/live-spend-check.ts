/**
 * Live check of the atomic AI spend controls against the real OpenAI API (operator tool, docs/hosted-preview-v0.5.0.md §8).
 *
 *   pnpm ai:spend-check --fake                                  # no network, no cost: exercises the same code path
 *   LIVE_SPEND_CHECK_CONFIRM=yes OPENAI_API_KEY=… pnpm ai:spend-check   # 3 tiny paid requests (well under $0.01)
 *
 * Fires SPEND_CHECK_PARALLEL (default 8) identical, tiny Responses API requests AT THE SAME TIME through
 * `guardedLiveCall`, under a temporary cap of SPEND_CHECK_CAP_USD (default $0.005 — with gpt-5.4-mini each request reserves about
 * $0.0014, so 3 of 8 fit) above today's committed spend.
 * Only as many requests as fit under the cap may be sent; the rest must be refused before reaching OpenAI. Then it
 * compares the ledger with the usage OpenAI reported and prints the figures to compare with the OpenAI usage
 * dashboard. Runs against a LOCAL database only (the ledger of the operator machine), never against the preview.
 */
import { randomUUID } from "node:crypto";
import { closeDb, withLedger } from "@/lib/db";
import { classifyDatabaseUrl } from "@/lib/db/target";
import { env } from "@/lib/env";
import { AppError } from "@/lib/api/errors";
import { getOpenAI, modelStatus, pricingFor } from "@/lib/openai/client";
import { guardedLiveCall, inputTokenUpperBound, maxRequestCostMicroUsd, responseUsage, type LiveRequest, type ReportedUsage } from "@/features/ai-agent/spend";

export type SpendCheckCall = (body: Record<string, unknown>) => Promise<ReportedUsage | null>;
export type SpendCheckOptions = { model: string; parallel: number; capMicro: number; maxOutputTokens: number; call: SpendCheckCall };

type Row = { status: string; reserved: number; charged: number; input_tokens: number | null; output_tokens: number | null };

async function committedToday(): Promise<number> {
  const [r] = await withLedger((tx) => tx<{ micro: number }[]>`
    select coalesce(max(committed_micro_usd), 0)::float8 as micro from private.ai_spend_days where day = (now() at time zone 'UTC')::date`);
  return Number(r?.micro ?? 0);
}

export async function runSpendCheck(o: SpendCheckOptions) {
  const correlationId = randomUUID();
  const body = { model: o.model, input: "Reply with the single word OK.", max_output_tokens: o.maxOutputTokens, store: false };
  const req: LiveRequest = { kind: "RESPONSE", model: o.model, inputTokensUpperBound: inputTokenUpperBound(body), maxOutputTokens: o.maxOutputTokens };
  const bound = maxRequestCostMicroUsd(req);
  if (!bound.ok) throw new Error(`Cannot bound a request to ${o.model} (${bound.reason}); add verified pricing to MODEL_PRICING first.`);

  const base = await committedToday();
  const cap = base + o.capMicro;
  const reported: ReportedUsage[] = [];
  const outcomes = await Promise.allSettled(
    Array.from({ length: o.parallel }, () =>
      guardedLiveCall({ orgId: null, operatorCheck: true, correlationId }, req, async () => {
        const usage = await o.call(body);
        if (usage) reported.push(usage);
        return { value: usage, usage };
      }, { capMicroUsd: cap }),
    ),
  );
  const refused = outcomes.filter((x) => x.status === "rejected" && x.reason instanceof AppError && x.reason.code === "BUDGET_EXCEEDED").length;
  const sent = outcomes.length - refused;
  const failed = outcomes.filter((x) => x.status === "rejected").length - refused;

  const rows = await withLedger((tx) => tx<Row[]>`select status, reserved_micro_usd::float8 as reserved, charged_micro_usd::float8 as charged,
      input_tokens, output_tokens from private.ai_spend_reservations where correlation_id = ${correlationId}::uuid`);
  const committedDelta = (await committedToday()) - base;
  const ledgerCharged = rows.reduce((n, r) => n + r.charged, 0);
  const sum = (k: "inputTokens" | "outputTokens") => reported.reduce((n, u) => n + u[k], 0);
  const ledgerTokens = (k: "input_tokens" | "output_tokens") => rows.reduce((n, r) => n + (r[k] ?? 0), 0);

  const checks = {
    "only requests that fit under the cap were sent": sent <= Math.floor(o.capMicro / bound.microUsd),
    "committed spend stayed within the cap": committedDelta <= o.capMicro,
    "one ledger reservation per sent request": rows.length === sent,
    "no request cost more than its reservation": rows.every((r) => r.charged <= r.reserved),
    "every successful request was settled to reported usage": rows.filter((r) => r.status === "SETTLED").length === reported.length,
    "ledger tokens equal the tokens OpenAI reported": ledgerTokens("input_tokens") === sum("inputTokens") && ledgerTokens("output_tokens") === sum("outputTokens"),
    // Without these, a run in which every admitted call failed (or returned no usage) would pass vacuously.
    "every sent request succeeded and reported usage": sent > 0 && failed === 0 && reported.length === sent,
    "at least one reservation was settled to reported usage": rows.some((r) => r.status === "SETTLED") && sum("inputTokens") + sum("outputTokens") > 0,
  };
  return {
    model: o.model, correlationId, parallel: o.parallel, capMicroUsd: o.capMicro, perRequestBoundMicroUsd: bound.microUsd,
    expectedMaxSent: Math.floor(o.capMicro / bound.microUsd), sent, refused, failed,
    statuses: rows.reduce<Record<string, number>>((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {}),
    reportedUsage: { inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens") },
    ledgerChargedMicroUsd: ledgerCharged, ledgerChargedUsd: ledgerCharged / 1_000_000, committedDeltaMicroUsd: committedDelta,
    checks, ok: Object.values(checks).every(Boolean),
  };
}

async function main() {
  const fake = process.argv.includes("--fake");
  const e = env();
  const fail = (m: string): never => {
    console.error(`live-spend-check: ${m}`);
    process.exit(2);
  };
  if (classifyDatabaseUrl(e.DATABASE_URL, process.env.DATABASE_TARGET) !== "local") fail("run this against a LOCAL database (pnpm db:reset first), never against the hosted preview.");
  const parallel = Number(process.env.SPEND_CHECK_PARALLEL ?? 8);
  const capUsd = Number(process.env.SPEND_CHECK_CAP_USD ?? 0.005);
  if (!Number.isInteger(parallel) || parallel < 2 || parallel > 20) fail("SPEND_CHECK_PARALLEL must be an integer from 2 to 20.");
  if (!Number.isFinite(capUsd) || capUsd <= 0 || capUsd > 0.05) fail("SPEND_CHECK_CAP_USD must be > 0 and <= 0.05.");
  if (!pricingFor(e.OPENAI_MODEL)) fail(`no verified pricing for OPENAI_MODEL=${e.OPENAI_MODEL} (${modelStatus(e.OPENAI_MODEL)}); live calls to it are refused.`);

  let call: SpendCheckCall;
  if (fake) {
    call = async () => {
      await new Promise((r) => setTimeout(r, 50));
      return { inputTokens: 20, outputTokens: 40 };
    };
  } else {
    if (process.env.LIVE_SPEND_CHECK_CONFIRM !== "yes") fail("this sends paid OpenAI requests. Re-run with LIVE_SPEND_CHECK_CONFIRM=yes (or --fake).");
    const client = getOpenAI() ?? fail("OPENAI_API_KEY is not set.");
    call = async (body) => {
      const r = await client.responses.create(body as never);
      return responseUsage(r.usage);
    };
  }

  const report = await runSpendCheck({ model: e.OPENAI_MODEL, parallel, capMicro: Math.floor(capUsd * 1_000_000), maxOutputTokens: 256, call });
  console.log(JSON.stringify({ mode: fake ? "fake (no network)" : "live", ...report }, null, 2));
  if (!fake) {
    console.log(`\nCompare with the OpenAI dashboard (Usage, this project, model ${report.model}, today; it can lag by several minutes):` +
      `\n  requests ≈ ${report.sent}, input tokens = ${report.reportedUsage.inputTokens}, output tokens = ${report.reportedUsage.outputTokens}` +
      `\n  the ledger charged $${report.ledgerChargedUsd.toFixed(6)} — it should be at or slightly above the dashboard cost (rounded up per request).`);
  }
  await closeDb();
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1]?.endsWith("live-spend-check.ts")) {
  main().catch(async (err) => {
    console.error("live-spend-check failed:", err instanceof Error ? err.message : err);
    await closeDb().catch(() => undefined);
    process.exit(1);
  });
}
