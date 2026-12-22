import "server-only";
import { withLedger, pgErrorCode, PG, type Tx } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { noteUsageLevel } from "@/features/ai-agent/spend";
import { usageLevel } from "@/features/ai-budget/rules";

/**
 * Platform-level administration of per-organization AI budgets (private.ai_budget_*). These functions are the only
 * writers of allocations, period status and the platform kill switch. They are NOT exposed to clinic users: in this
 * PR they are called by the operator script (scripts/ai-budget.ts) and by tests; the platform-administrator
 * dashboard (a later PR) will call them behind a platform-level permission.
 *
 * Every amount is integer micro-USD. Every allocation change is an append-only adjustment row with an idempotency
 * key: repeating a request with the same key returns the first result and changes nothing; reusing a key for a
 * different change is refused (CONFLICT).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type AdjustmentKind = "ALLOCATION" | "INCREASE" | "DECREASE" | "TOP_UP" | "CORRECTION";
export type Actor = { userId: string | null; reason: string };

function assertAmount(micro: number) {
  if (!Number.isSafeInteger(micro)) throw new AppError("VALIDATION_FAILED", "Amounts must be whole micro-USD.");
}
function assertActor(a: Actor) {
  if (a.userId !== null && !UUID.test(a.userId)) throw new AppError("VALIDATION_FAILED", "Invalid actor.");
  if (a.reason.trim().length < 3 || a.reason.length > 500) throw new AppError("VALIDATION_FAILED", "A reason (3–500 characters) is required.");
}

type ExistingAdjustment = { org: string; period: string; kind: string; amount: number; start: Date; end: Date };
async function existingAdjustment(tx: Tx, key: string): Promise<ExistingAdjustment | undefined> {
  const [a] = await tx<ExistingAdjustment[]>`select a.organization_id as org, a.period_id as period, a.kind, a.amount_micro_usd::float8 as amount,
      p.period_start as start, p.period_end as "end"
    from private.ai_budget_adjustments a join private.ai_budget_periods p on p.id = a.period_id where a.idempotency_key = ${key}`;
  return a;
}

/** Whether a stored opening (ALLOCATION) is exactly the requested one: same clinic, amount and billing dates. */
function sameOpening(prior: ExistingAdjustment, req: { orgId: string; start: Date; end: Date; allocationMicroUsd: number }) {
  return prior.kind === "ALLOCATION" && prior.org === req.orgId && prior.amount === req.allocationMicroUsd
    && prior.start.getTime() === req.start.getTime() && prior.end.getTime() === req.end.getTime();
}

/**
 * Opens a billing period for an organization with its initial allocation (ALLOCATION adjustment). Periods of one
 * organization cannot overlap (database exclusion constraint). Public demo sandboxes never get an allowance.
 */
export async function openBudgetPeriod(input: { orgId: string; start: Date; end: Date; allocationMicroUsd: number; idempotencyKey: string } & { actor: Actor }): Promise<{ periodId: string; created: boolean }> {
  assertActor(input.actor);
  assertAmount(input.allocationMicroUsd);
  if (!UUID.test(input.orgId)) throw new AppError("VALIDATION_FAILED", "Invalid organization.");
  if (!(input.end.getTime() > input.start.getTime())) throw new AppError("VALIDATION_FAILED", "The period must end after it starts.");
  if (!(input.allocationMicroUsd > 0)) throw new AppError("VALIDATION_FAILED", "The allocation must be positive.");
  try {
    return await withLedger(async (tx) => {
      const prior = await existingAdjustment(tx, input.idempotencyKey);
      if (prior) {
        if (!sameOpening(prior, input)) throw new AppError("CONFLICT", "This idempotency key was already used for a different change.");
        return { periodId: prior.period, created: false };
      }
      const [o] = await tx<{ is_demo: boolean }[]>`select is_demo from public.organizations where id = ${input.orgId}::uuid for share`;
      if (!o) throw new AppError("NOT_FOUND", "Organization not found.");
      if (o.is_demo) throw new AppError("FORBIDDEN", "Public demo sandboxes cannot receive a paid AI allowance.");
      const [p] = await tx<{ id: string }[]>`insert into private.ai_budget_periods (organization_id, period_start, period_end, allocated_micro_usd)
        values (${input.orgId}::uuid, ${input.start}, ${input.end}, ${input.allocationMicroUsd}) returning id`;
      await tx`insert into private.ai_budget_adjustments (organization_id, period_id, kind, amount_micro_usd, reason, actor_user_id, idempotency_key)
        values (${input.orgId}::uuid, ${p!.id}::uuid, 'ALLOCATION', ${input.allocationMicroUsd}, ${input.actor.reason}, ${input.actor.userId}, ${input.idempotencyKey})`;
      await tx`insert into private.ai_budget_audit (organization_id, period_id, action, actor_user_id, reason, details)
        values (${input.orgId}::uuid, ${p!.id}::uuid, 'PERIOD_OPENED', ${input.actor.userId}, ${input.actor.reason},
          ${tx.json({ start: input.start.toISOString(), end: input.end.toISOString(), allocationMicroUsd: input.allocationMicroUsd })})`;
      return { periodId: p!.id, created: true };
    });
  } catch (err) {
    const code = pgErrorCode(err);
    if (code === PG.EXCLUSION_VIOLATION || code === PG.UNIQUE_VIOLATION) {
      // A concurrent request with the same key may have committed first. Its identical period then trips the
      // no-overlap constraint (or the key's unique index) here: that is a replay, not a conflict.
      const prior = await withLedger((tx) => existingAdjustment(tx, input.idempotencyKey));
      if (prior && sameOpening(prior, input)) return { periodId: prior.period, created: false };
      if (prior || code === PG.UNIQUE_VIOLATION) throw new AppError("CONFLICT", "This idempotency key was already used for a different change.");
      throw new AppError("CONFLICT", "This organization already has a billing period overlapping those dates.");
    }
    throw err;
  }
}

/**
 * Changes a period's allowance: INCREASE / TOP_UP (positive), DECREASE (negative), CORRECTION (either sign). The
 * allowance may not become negative; it may drop below what is already committed, in which case new requests are
 * refused until it is raised again. Usage warnings are re-evaluated against the new allowance.
 */
export async function adjustAllowance(input: { orgId: string; periodId: string; kind: Exclude<AdjustmentKind, "ALLOCATION">; amountMicroUsd: number; idempotencyKey: string; actor: Actor }): Promise<{ allocatedMicroUsd: number; applied: boolean }> {
  assertActor(input.actor);
  assertAmount(input.amountMicroUsd);
  const a = input.amountMicroUsd;
  if (a === 0 || ((input.kind === "INCREASE" || input.kind === "TOP_UP") && a < 0) || (input.kind === "DECREASE" && a > 0)) {
    throw new AppError("VALIDATION_FAILED", "The amount's sign does not match the kind of adjustment.");
  }
  try {
    return await withLedger(async (tx) => {
      // The period row lock serializes this with reservations and with other adjustments of the same period.
      const [p] = await tx<{ allocated: number; committed: number; warned: number }[]>`
        select allocated_micro_usd::float8 as allocated, committed_micro_usd::float8 as committed, warned_pct as warned
        from private.ai_budget_periods where id = ${input.periodId}::uuid and organization_id = ${input.orgId}::uuid for update`;
      if (!p) throw new AppError("NOT_FOUND", "Billing period not found.");
      const prior = await existingAdjustment(tx, input.idempotencyKey);
      if (prior) {
        if (prior.org !== input.orgId || prior.period !== input.periodId || prior.kind !== input.kind || prior.amount !== a) throw new AppError("CONFLICT", "This idempotency key was already used for a different change.");
        return { allocatedMicroUsd: p.allocated, applied: false };
      }
      const allocated = p.allocated + a;
      if (allocated < 0 || !Number.isSafeInteger(allocated)) throw new AppError("VALIDATION_FAILED", "The allowance cannot become negative.");
      await tx`insert into private.ai_budget_adjustments (organization_id, period_id, kind, amount_micro_usd, reason, actor_user_id, idempotency_key)
        values (${input.orgId}::uuid, ${input.periodId}::uuid, ${input.kind}, ${a}, ${input.actor.reason}, ${input.actor.userId}, ${input.idempotencyKey})`;
      // An increase re-arms the warnings below the new level; a decrease may trigger one now.
      await tx`update private.ai_budget_periods set allocated_micro_usd = ${allocated},
          warned_pct = least(warned_pct, ${usageLevel(p.committed, allocated)}), updated_at = now()
        where id = ${input.periodId}::uuid`;
      await noteUsageLevel(tx, input.periodId);
      return { allocatedMicroUsd: allocated, applied: true };
    });
  } catch (err) {
    if (pgErrorCode(err) === PG.UNIQUE_VIOLATION) throw new AppError("CONFLICT", "This idempotency key was already used.");
    throw err;
  }
}

/** Pause, resume or close one organization's billing period. In-flight requests still settle against it. */
export async function setPeriodStatus(input: { orgId: string; periodId: string; status: "ACTIVE" | "PAUSED" | "CLOSED"; actor: Actor }) {
  assertActor(input.actor);
  await withLedger(async (tx) => {
    const [p] = await tx<{ status: string }[]>`select status from private.ai_budget_periods
      where id = ${input.periodId}::uuid and organization_id = ${input.orgId}::uuid for update`;
    if (!p) throw new AppError("NOT_FOUND", "Billing period not found.");
    if (p.status === "CLOSED") throw new AppError("CONFLICT", "A closed billing period cannot be changed.");
    if (p.status === input.status) return;
    await tx`update private.ai_budget_periods set status = ${input.status}, updated_at = now() where id = ${input.periodId}::uuid`;
    await tx`insert into private.ai_budget_audit (organization_id, period_id, action, actor_user_id, reason, details)
      values (${input.orgId}::uuid, ${input.periodId}::uuid, 'PERIOD_STATUS_CHANGED', ${input.actor.userId}, ${input.actor.reason}, ${tx.json({ from: p.status, to: input.status })})`;
  });
}

/** Platform-wide emergency switch for every live AI request (all organizations), effective immediately. */
export async function setPlatformLiveAiPaused(paused: boolean, actor: Actor) {
  assertActor(actor);
  await withLedger(async (tx) => {
    const [c] = await tx<{ paused: boolean }[]>`select live_ai_paused as paused from private.ai_platform_controls where id for update`;
    if (c && c.paused === paused) return;
    await tx`insert into private.ai_platform_controls (id, live_ai_paused) values (true, ${paused})
      on conflict (id) do update set live_ai_paused = excluded.live_ai_paused, updated_at = now()`;
    await tx`insert into private.ai_budget_audit (action, actor_user_id, reason) values (${paused ? "PLATFORM_PAUSED" : "PLATFORM_RESUMED"}, ${actor.userId}, ${actor.reason})`;
  });
}
