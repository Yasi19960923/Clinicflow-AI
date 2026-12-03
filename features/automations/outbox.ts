import { asSystem, type Tx } from "@/lib/db";
import { effectiveExecutor } from "@/features/automations/executor-policy";

/**
 * Transactional outbox. Events are written in the same transaction as the
 * business change, and the jobs they trigger are enqueued atomically with
 * unique dedup keys (delivery is at-least-once; handlers are idempotent).
 */
export type EventType =
  | "lead.created" | "lead.updated" | "lead.qualified" | "message.received" | "message.sent" | "conversation.resolved"
  | "conversation.handover_requested" | "appointment.requested" | "appointment.confirmed" | "appointment.rescheduled"
  | "appointment.cancelled" | "appointment.no_show" | "contact.opted_out" | "knowledge.published" | "automation.failed";

/** event type -> [job type, workflow key] */
const EVENT_JOBS: Partial<Record<EventType, Array<[string, string]>>> = {
  "lead.created": [["website_lead_capture", "wf02_website_lead_capture"]],
  "appointment.confirmed": [["appointment_confirmation", "wf03_booking_confirmation"]],
  "appointment.rescheduled": [["appointment_rescheduled", "wf05_appointment_rescheduling"]],
  "appointment.cancelled": [["appointment_cancelled", "wf05_appointment_rescheduling"]],
  "appointment.no_show": [["no_show_recovery", "wf07_no_show_recovery"]],
  "conversation.handover_requested": [["handover_notify", "wf08_ai_human_handover"]],
  "contact.opted_out": [["opt_out_cleanup", "wf11_contact_opt_out"]],
  "knowledge.published": [["knowledge_index", "wf12_knowledge_sync"]],
};

export type EmitArgs = {
  orgId: string;
  type: EventType;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
  idempotencyKey: string;
  correlationId?: string;
};

export async function emitEvent(tx: Tx, args: EmitArgs): Promise<string | null> {
  return asSystem(tx, () => emitEventInner(tx, args));
}

async function emitEventInner(tx: Tx, args: EmitArgs): Promise<string | null> {
  const [evt] = await tx<{ id: string; correlation_id: string }[]>`
    insert into outbox_events (organization_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key, correlation_id)
    values (${args.orgId}, ${args.type}, ${args.aggregateType}, ${args.aggregateId}, ${tx.json((args.payload ?? {}) as Record<string, never>)},
            ${args.idempotencyKey}, coalesce(${args.correlationId ?? null}::uuid, gen_random_uuid()))
    on conflict (organization_id, idempotency_key) do nothing
    returning id, correlation_id`;
  if (!evt) return null; // duplicate event — already processed
  for (const [jobType, workflowKey] of EVENT_JOBS[args.type] ?? []) {
    await enqueueJob(tx, {
      orgId: args.orgId, jobType, workflowKey, payload: { ...(args.payload ?? {}), eventId: evt.id, aggregateId: args.aggregateId },
      dedupKey: `${jobType}:${evt.id}`, correlationId: evt.correlation_id,
    });
  }
  await tx`update outbox_events set status = 'DISPATCHED', dispatched_at = now() where id = ${evt.id}`;
  return evt.id;
}

export type EnqueueArgs = {
  orgId: string;
  jobType: string;
  workflowKey: string;
  payload: Record<string, unknown>;
  dedupKey: string;
  runAt?: Date;
  correlationId?: string | null;
  maxAttempts?: number;
};

/** Enqueue a job for the workflow's single authoritative executor (built-in or n8n; built-in-only workflows always get BUILT_IN). */
export async function enqueueJob(tx: Tx, args: EnqueueArgs): Promise<string | null> {
  return asSystem(tx, () => enqueueJobInner(tx, args));
}

async function enqueueJobInner(tx: Tx, args: EnqueueArgs): Promise<string | null> {
  const [wf] = await tx<{ executor: string; is_enabled: boolean }[]>`
    select executor, is_enabled from automation_workflows where organization_id = ${args.orgId} and key = ${args.workflowKey}`;
  if (wf && !wf.is_enabled) return null;
  const [job] = await tx<{ id: string }[]>`
    insert into jobs (organization_id, job_type, workflow_key, executor, payload, dedup_key, run_at, correlation_id, max_attempts)
    values (${args.orgId}, ${args.jobType}, ${args.workflowKey}, ${effectiveExecutor(args.workflowKey, wf?.executor)},
            ${tx.json(args.payload as Record<string, never>)}, ${args.dedupKey}, ${args.runAt ?? new Date()}, ${args.correlationId ?? null}::uuid, ${args.maxAttempts ?? 5})
    on conflict (organization_id, dedup_key) do nothing
    returning id`;
  return job?.id ?? null;
}

export async function cancelJobs(tx: Tx, orgId: string, dedupPrefix: string) {
  await asSystem(tx, () => tx`update jobs set status = 'CANCELLED', updated_at = now()
           where organization_id = ${orgId} and dedup_key like ${dedupPrefix + "%"} and status in ('PENDING','FAILED')`);
}
