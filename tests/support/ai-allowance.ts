/**
 * Test support for per-organization AI budgets: the spend ledger admits a paid request only for an organization on
 * LIVE_AI_ORGANIZATION_IDS with an ACTIVE billing period that covers now (features/ai-agent/spend.ts).
 */
import { withService } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";

const savedIds = process.env.LIVE_AI_ORGANIZATION_IDS;

/** Allow live AI for `orgIds` and give each a period [now − 1 day, now + 30 days) with `allocatedMicroUsd`. */
export async function grantLiveAllowance(orgIds: string[], allocatedMicroUsd = 5_000_000) {
  const current = (process.env.LIVE_AI_ORGANIZATION_IDS ?? "").split(",").filter(Boolean);
  process.env.LIVE_AI_ORGANIZATION_IDS = [...new Set([...current, ...orgIds])].join(",");
  resetEnvCache();
  const ids: string[] = [];
  for (const orgId of orgIds) {
    const [p] = await withService((tx) => tx<{ id: string }[]>`insert into private.ai_budget_periods (organization_id, period_start, period_end, allocated_micro_usd)
      values (${orgId}, now() - interval '1 day', now() + interval '30 days', ${allocatedMicroUsd}) returning id`);
    ids.push(p!.id);
  }
  return ids;
}

/**
 * Removes every billing period, adjustment, audit entry and reservation, resets the platform switch and restores the
 * live-AI allowlist. Periods and adjustments are append-only for the service role, so this runs as the database
 * owner (tests only).
 */
export async function clearAllowances() {
  await withService(async (tx) => {
    await tx`reset role`;
    await tx`delete from private.ai_spend_reservations`;
    await tx`delete from private.ai_budget_adjustments`;
    await tx`delete from private.ai_budget_audit`;
    await tx`delete from private.ai_budget_periods`;
    await tx`update private.ai_platform_controls set live_ai_paused = false`;
    await tx`delete from public.notifications where dedup_key like 'ai-allowance:%' or dedup_key like 'budget:%'`;
  });
  if (savedIds === undefined) delete process.env.LIVE_AI_ORGANIZATION_IDS;
  else process.env.LIVE_AI_ORGANIZATION_IDS = savedIds;
  resetEnvCache();
}
