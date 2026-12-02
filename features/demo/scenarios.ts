import "server-only";
import { randomUUID } from "node:crypto";
import { withService, withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { pgErrorCode } from "@/lib/db";
import { bookAppointment, getAvailableSlots } from "@/features/appointments/service";
import { enqueueJob } from "@/features/automations/outbox";
import { runDueJobs } from "@/features/automations/worker";

type Ctx = { userId: string; orgId: string };

/** Scenario E: fast-forward one confirmed appointment's reminder job and execute it. */
export async function scenarioReminder(ctx: Ctx) {
  const job = await withService(async (tx) => {
    const [j] = await tx<{ id: string; appointment_id: string }[]>`
      select j.id, j.payload->>'appointmentId' as appointment_id from jobs j join appointments a on a.id = (j.payload->>'appointmentId')::uuid
      where j.organization_id = ${ctx.orgId} and j.job_type = 'appointment_reminder' and j.status = 'PENDING' and a.status = 'CONFIRMED' and a.starts_at > now()
      order by j.run_at limit 1`;
    if (!j) return null;
    await tx`update jobs set run_at = now() where id = ${j.id}`; // demo fast-forward
    return j;
  });
  if (!job) throw new AppError("NOT_FOUND", "No pending reminder found. Book a confirmed appointment first.");
  const summary = await runDueJobs({ orgId: ctx.orgId, limit: 20 });
  const [state] = await withService((tx) => tx<{ status: string }[]>`select status from jobs where id = ${job.id}`);
  return { appointmentId: job.appointment_id, jobStatus: state?.status, worker: summary, note: "Reminder job run_at was fast-forwarded for the demo; delivery is simulated." };
}

/** Scenario F: a calendar-sync job that fails twice, retries with backoff (fast-forwarded), then recovers. */
export async function scenarioFailureRecovery(ctx: Ctx) {
  const jobId = await withService(async (tx) => {
    const [a] = await tx<{ id: string }[]>`select id from appointments where organization_id = ${ctx.orgId} and status = 'CONFIRMED' and starts_at > now() limit 1`;
    return enqueueJob(tx, { orgId: ctx.orgId, jobType: "calendar_sync", workflowKey: "wf10_integration_failure_recovery", payload: { appointmentId: a?.id ?? null, simulateFailures: 2 }, dedupKey: `scenario-f:${randomUUID()}`, maxAttempts: 5 });
  });
  const attempts: Array<{ attempt: number; status: string; error: string | null; nextRunAt: string | null }> = [];
  for (let i = 0; i < 3; i++) {
    await withService((tx) => tx`update jobs set run_at = now() where id = ${jobId} and status in ('PENDING','FAILED')`); // fast-forward backoff
    await runDueJobs({ orgId: ctx.orgId, limit: 20 });
    const [j] = await withService((tx) => tx<{ status: string; attempts: number; last_error_code: string | null; run_at: Date }[]>`select status, attempts, last_error_code, run_at from jobs where id = ${jobId}`);
    attempts.push({ attempt: j!.attempts, status: j!.status, error: j!.last_error_code, nextRunAt: j!.status === "FAILED" ? j!.run_at.toISOString() : null });
    if (j!.status === "SUCCEEDED") break;
  }
  return { jobId, attempts, note: "Backoff delays (exponential with jitter) were fast-forwarded for the demo." };
}

/** Scenario G: N concurrent booking attempts for the same slot — the exclusion constraint lets exactly one succeed. */
export async function scenarioConcurrentBooking(ctx: Ctx, attempts = 5) {
  const target = await withService(async (tx) => {
    const [svc] = await tx<{ service_id: string; branch_id: string }[]>`
      select ps.service_id, pa.branch_id from provider_services ps join provider_availability pa on pa.provider_id = ps.provider_id
      join services s on s.id = ps.service_id where ps.organization_id = ${ctx.orgId} and s.is_active limit 1`;
    if (!svc) return null;
    const { slots } = await getAvailableSlots(tx, ctx.orgId, { serviceId: svc.service_id, branchId: svc.branch_id, days: 7, staffBooking: true });
    const slot = slots[Math.min(5, slots.length - 1)];
    const contacts = await tx<{ id: string }[]>`select id from contacts where organization_id = ${ctx.orgId} and archived_at is null and merged_into_id is null limit ${attempts}`;
    return slot ? { ...svc, slot, contacts } : null;
  });
  if (!target) throw new AppError("NOT_FOUND", "No available slot found for the test.");
  const results = await Promise.allSettled(target.contacts.map((c) => withUser(ctx.userId, (tx) => bookAppointment(tx, ctx.orgId, {
    contactId: c.id, serviceId: target.service_id, branchId: target.branch_id, providerId: target.slot.providerId, startsAt: target.slot.startsAt, status: "CONFIRMED", adminNotes: "Scenario G concurrency test (demo)",
  }, { userId: ctx.userId, source: "USER" }))));
  return {
    slot: target.slot.startsAt.toISOString(),
    attempts: results.length,
    succeeded: results.filter((r) => r.status === "fulfilled").length,
    rejected: results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason instanceof AppError ? (r as PromiseRejectedResult).reason.code : "ERROR"),
  };
}

/** Scenario H: attempt to read and write another tenant's data under the caller's RLS context. */
export async function scenarioCrossTenant(ctx: Ctx) {
  const [other] = await withService((tx) => tx<{ id: string; leads: number }[]>`
    select o.id, (select count(*)::int from leads l where l.organization_id = o.id) as leads from organizations o where o.id <> ${ctx.orgId} order by o.created_at limit 1`);
  if (!other) throw new AppError("NOT_FOUND", "No second tenant exists in this database.");
  const visible = await withUser(ctx.userId, (tx) => tx<{ n: number }[]>`select count(*)::int as n from leads where organization_id = ${other.id}`);
  let insertResult = "allowed";
  try {
    await withUser(ctx.userId, (tx) => tx`insert into contacts (organization_id, full_name) values (${other.id}, 'Cross-tenant probe')`);
  } catch (err) {
    insertResult = pgErrorCode(err) === "42501" ? "rejected by RLS (42501)" : `rejected (${pgErrorCode(err) ?? "error"})`;
  }
  const forgedApi = "API handlers never accept organization_id from clients; the active org comes from a server-validated membership.";
  return { otherTenantLeadsActual: other.leads, otherTenantLeadsVisibleToYou: visible[0]?.n ?? 0, crossTenantInsert: insertResult, forgedApi };
}
