import "server-only";
import { asSystem, type Tx } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { env } from "@/lib/env";

/**
 * Deployment-wide daily spend cap for LIVE OpenAI calls (all organizations together, UTC day), based on the estimated
 * costs recorded in ai_usage_events. Complements the per-organization request budget (ai_configurations) and the demo
 * quota. A cap of 0 blocks every live call. The check runs before a call, so one in-flight call can exceed the cap by
 * at most its own cost (bounded by OPENAI_MAX_OUTPUT_TOKENS). Pricing is an assumption (lib/openai/client.ts).
 */
export function spendCapReached(spentMicroUsd: number, capUsd: number): boolean {
  if (!(capUsd > 0)) return true;
  return spentMicroUsd >= Math.round(capUsd * 1_000_000);
}

export async function liveSpendTodayMicroUsd(tx: Tx): Promise<number> {
  // Cross-tenant aggregate (a single number, no tenant data): read with service privileges inside the caller's tx.
  const [row] = await asSystem(tx, () => tx<{ micro: number }[]>`
    select coalesce(sum(estimated_cost_micro_usd), 0)::float8 as micro from ai_usage_events
    where provider = 'openai' and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'`);
  return Number(row?.micro ?? 0);
}

export async function liveSpendCapReached(tx: Tx): Promise<boolean> {
  return spendCapReached(await liveSpendTodayMicroUsd(tx), env().OPENAI_DAILY_SPEND_CAP_USD);
}

export async function assertLiveSpendAvailable(tx: Tx): Promise<void> {
  if (await liveSpendCapReached(tx)) throw new AppError("BUDGET_EXCEEDED", "The daily AI spend limit for this deployment has been reached.");
}
