import "server-only";
import { withLedger } from "@/lib/db";
import { usageLevel, usedPercent, type UsageLevel } from "@/features/ai-budget/rules";

/**
 * Per-clinic AI usage, read from the AUTHORITATIVE spend ledger (private.ai_budget_periods and
 * private.ai_spend_reservations), not from the ai_usage_events activity log. Every paid request has a reservation
 * row committed before it is sent and settled in its own transaction, so this includes the requests that
 * ai_usage_events can miss (an embedding whose document was deleted meanwhile, a chunk write that rolled back, a
 * request transaction that failed after the call).
 *
 * The amounts are this deployment's CONSERVATIVE ESTIMATES (input at the uncached rate, worst case for requests
 * whose outcome is unknown); they are not the provider's invoice, which is only available in aggregate for the
 * whole API key.
 *
 * Callers pass an organization id they have verified (requireAuth / requirePage); every read is filtered by that id.
 * Reads use the ledger's own short transaction (withLedger), never a role switch inside the caller's transaction:
 * callers such as the analytics API run several queries concurrently on one transaction, and a temporary
 * service-role switch there would also apply to those other queries.
 */
export type OrgAiUsage = {
  period: {
    id: string;
    start: Date;
    end: Date;
    status: "ACTIVE" | "PAUSED" | "CLOSED";
    /**
     * Whether the period covers now. A period that has ended without a successor admits nothing (requests are
     * refused with NO_ALLOWANCE, as in reserveSpend), so its remaining balance is not available: availableMicroUsd is 0.
     */
    current: boolean;
    allocatedMicroUsd: number;
    committedMicroUsd: number;
    /** Requests in flight, counted at their worst case until they settle. */
    reservedMicroUsd: number;
    /** Requests settled at the provider-reported usage (estimated cost). */
    settledMicroUsd: number;
    /** Requests that failed, timed out, reported no usage or were abandoned: kept at their worst case. */
    uncertainMicroUsd: number;
    availableMicroUsd: number;
    usedPercent: number;
    level: UsageLevel;
    requests: { settled: number; uncertain: number; released: number; inFlight: number };
    byKind: { response: number; embedding: number };
  } | null;
};

const n = (v: unknown) => Number(v ?? 0);

/** The billing period that covers now (or, if none does, the most recent one, with `current: false`) with its ledger breakdown. */
export async function orgAiUsage(orgId: string): Promise<OrgAiUsage> {
  return withLedger(async (tx) => {
    const [p] = await tx<{ id: string; start: Date; end: Date; status: "ACTIVE" | "PAUSED" | "CLOSED"; current: boolean; allocated: number; committed: number }[]>`
      select id, period_start as start, period_end as "end", status, period_end > now() as current,
        allocated_micro_usd::float8 as allocated, committed_micro_usd::float8 as committed
      from private.ai_budget_periods where organization_id = ${orgId}::uuid and period_start <= now()
      order by (period_end > now()) desc, period_start desc limit 1`;
    if (!p) return { period: null };
    const [r] = await tx<Record<string, number>[]>`
      select
        coalesce(sum(charged_micro_usd) filter (where status = 'RESERVED'), 0)::float8 as reserved,
        coalesce(sum(charged_micro_usd) filter (where status = 'SETTLED'), 0)::float8 as settled,
        coalesce(sum(charged_micro_usd) filter (where status in ('UNCERTAIN','EXPIRED')), 0)::float8 as uncertain,
        count(*) filter (where status = 'SETTLED')::int as n_settled,
        count(*) filter (where status in ('UNCERTAIN','EXPIRED'))::int as n_uncertain,
        count(*) filter (where status = 'RELEASED')::int as n_released,
        count(*) filter (where status = 'RESERVED')::int as n_reserved,
        coalesce(sum(charged_micro_usd) filter (where kind = 'RESPONSE'), 0)::float8 as response,
        coalesce(sum(charged_micro_usd) filter (where kind = 'EMBEDDING'), 0)::float8 as embedding
      from private.ai_spend_reservations where budget_period_id = ${p.id}::uuid and organization_id = ${orgId}::uuid`;
    const allocated = n(p.allocated);
    const committed = n(p.committed);
    return {
      period: {
        id: p.id, start: p.start, end: p.end, status: p.status, current: p.current,
        allocatedMicroUsd: allocated, committedMicroUsd: committed,
        reservedMicroUsd: n(r?.reserved), settledMicroUsd: n(r?.settled), uncertainMicroUsd: n(r?.uncertain),
        availableMicroUsd: p.current ? Math.max(0, allocated - committed) : 0,
        usedPercent: usedPercent(committed, allocated), level: usageLevel(committed, allocated),
        requests: { settled: n(r?.n_settled), uncertain: n(r?.n_uncertain), released: n(r?.n_released), inFlight: n(r?.n_reserved) },
        byKind: { response: n(r?.response), embedding: n(r?.embedding) },
      },
    };
  });
}

/**
 * Estimated paid-AI cost charged to one organization for requests STARTED in [from, to], from the ledger: settled
 * actuals plus in-flight and uncertain requests at their worst case. Released requests (rejected by the provider
 * before any billable work) count 0.
 */
export async function orgLedgerCostMicroUsd(orgId: string, from: Date, to: Date): Promise<number> {
  const [row] = await withLedger((tx) => tx<{ micro: number }[]>`
    select coalesce(sum(charged_micro_usd), 0)::float8 as micro from private.ai_spend_reservations
    where organization_id = ${orgId}::uuid and created_at between ${from} and ${to} and status <> 'RELEASED'`);
  return n(row?.micro);
}
