/**
 * Operator tool for per-organization AI budgets (features/ai-budget/admin.ts) until the platform-administrator
 * dashboard exists. Amounts are given in USD as decimal strings and stored as integer micro-USD.
 *
 *   pnpm ai:budget status   --org <uuid>
 *   pnpm ai:budget open     --org <uuid> --usd 10 --start 2026-12-01T00:00:00Z --end 2027-01-01T00:00:00Z --key <id> --reason "…"
 *   pnpm ai:budget adjust   --org <uuid> --period <uuid> --kind INCREASE|DECREASE|TOP_UP|CORRECTION --usd 5 --key <id> --reason "…"
 *                           (DECREASE, and a negative CORRECTION, take a negative amount: --usd -5)
 *   pnpm ai:budget pause    --org <uuid> --period <uuid> --reason "…"     (resume / close likewise)
 *   pnpm ai:budget platform-pause  --reason "…"                           (platform-resume likewise)
 *
 * Against a LOCAL database it runs directly. Against any other database — judged by the URL, DATABASE_TARGET and the
 * server's own fingerprint (a hosted project behind a tunnel or alias looks local by URL) — it refuses unless
 * CONFIRM_HOSTED_LEDGER_WRITE is set to that database's host: a hosted ledger change is a production data change
 * and needs the owner's separate approval. The connection string is never printed (host only).
 */
import { closeDb, withLedger } from "@/lib/db";
import { classifyDatabaseUrl, hostOf, ledgerToolDecision, looksLikeHostedSupabase, SERVER_FINGERPRINT_SQL, type ServerFingerprint } from "@/lib/db/target";
import { env } from "@/lib/env";
import { adjustAllowance, openBudgetPeriod, setPeriodStatus, setPlatformLiveAiPaused, type AdjustmentKind } from "@/features/ai-budget/admin";
import { orgAiUsage } from "@/features/ai-budget/usage";
import { formatMicroUsd, parseUsdToMicro } from "@/features/ai-budget/rules";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
function need(name: string): string {
  const v = arg(name);
  if (!v) fail(`--${name} is required`);
  return v;
}
function fail(message: string): never {
  console.error(`Refused: ${message}`);
  process.exit(2);
}
function usd(): number {
  const raw = need("usd");
  const neg = raw.startsWith("-");
  const micro = parseUsdToMicro(neg ? raw.slice(1) : raw);
  if (micro === null || micro === 0) fail("--usd must be a non-zero amount with at most 6 decimals");
  return neg ? -micro : micro;
}
function date(name: string): Date {
  const d = new Date(need(name));
  if (Number.isNaN(d.getTime())) fail(`--${name} must be an ISO-8601 timestamp`);
  return d;
}

async function main() {
  const cmd = process.argv[2];
  const url = env().DATABASE_URL;
  // The URL alone is not enough: a hosted project reached through a tunnel or alias looks local, so ask the server too.
  const fp = await withLedger((tx) => tx.unsafe<ServerFingerprint[]>(SERVER_FINGERPRINT_SQL)).then(([r]) => r ?? null, () => null);
  const decision = ledgerToolDecision({
    target: classifyDatabaseUrl(url, process.env.DATABASE_TARGET),
    serverLooksHosted: fp ? looksLikeHostedSupabase(fp) : null,
    host: hostOf(url),
    confirmHost: process.env.CONFIRM_HOSTED_LEDGER_WRITE,
  });
  if (!decision.allowed) {
    await closeDb();
    fail(decision.reason);
  }
  const actor = { userId: null, reason: arg("reason") ?? "" };
  switch (cmd) {
    case "status": {
      const u = await orgAiUsage(need("org"));
      if (!u.period) console.log("No billing period: live AI requests for this organization are refused (NO_ALLOWANCE).");
      else {
        const p = u.period;
        console.log({ period: p.id, start: p.start.toISOString(), end: p.end.toISOString(), status: p.status, current: p.current,
          allocated: formatMicroUsd(p.allocatedMicroUsd, 6), committed: formatMicroUsd(p.committedMicroUsd, 6), settled: formatMicroUsd(p.settledMicroUsd, 6),
          inFlight: formatMicroUsd(p.reservedMicroUsd, 6), uncertain: formatMicroUsd(p.uncertainMicroUsd, 6), available: formatMicroUsd(p.availableMicroUsd, 6),
          usedPercent: p.usedPercent, requests: p.requests, note: "Conservative estimates from the spend ledger, not the provider invoice." });
      }
      break;
    }
    case "open":
      console.log(await openBudgetPeriod({ orgId: need("org"), start: date("start"), end: date("end"), allocationMicroUsd: usd(), idempotencyKey: need("key"), actor }));
      break;
    case "adjust":
      console.log(await adjustAllowance({ orgId: need("org"), periodId: need("period"), kind: need("kind") as Exclude<AdjustmentKind, "ALLOCATION">, amountMicroUsd: usd(), idempotencyKey: need("key"), actor }));
      break;
    case "pause":
    case "resume":
    case "close":
      await setPeriodStatus({ orgId: need("org"), periodId: need("period"), status: cmd === "pause" ? "PAUSED" : cmd === "resume" ? "ACTIVE" : "CLOSED", actor });
      console.log(`Period ${cmd === "pause" ? "paused" : cmd === "resume" ? "resumed" : "closed"}.`);
      break;
    case "platform-pause":
    case "platform-resume":
      await setPlatformLiveAiPaused(cmd === "platform-pause", actor);
      console.log(`Live AI ${cmd === "platform-pause" ? "paused" : "resumed"} for the whole platform.`);
      break;
    default:
      fail("usage: pnpm ai:budget status|open|adjust|pause|resume|close|platform-pause|platform-resume … (see the header of scripts/ai-budget.ts)");
  }
}

main().then(closeDb, async (err) => {
  console.error(`Failed: ${err instanceof Error ? err.message : "unknown error"}`);
  await closeDb();
  process.exit(1);
});
