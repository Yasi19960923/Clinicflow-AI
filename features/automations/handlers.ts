/**
 * Built-in job handlers (the demo/default executor for each workflow). Each
 * handler is idempotent: re-running it after a crash or duplicate delivery
 * must not send a second message (messages use deterministic idempotency keys).
 */
import { withService } from "@/lib/db";
import { getCalendarProvider } from "@/integrations/calendar/provider";
import { getCrmProvider } from "@/integrations/crm/provider";
import { ProviderError } from "@/integrations/types";
import { sendOutbound, type OutboundResult } from "@/features/conversations/messaging";
import type { Channel } from "@/features/conversations/policy";
import { formatSlotLocal } from "@/features/appointments/availability";
import { indexDocument } from "@/features/knowledge-base/indexing";
import type { JobRow } from "@/features/automations/jobs";
import { purgeExpiredData } from "@/features/privacy/retention";

export class HandlerError extends Error {
  constructor(public readonly code: string, public readonly retryable: boolean, message?: string) {
    super(message ?? code);
  }
}

export type Step = { step: string; status: string; detail?: string };
export type HandlerResult = { status?: "SUCCEEDED" | "SKIPPED"; output?: Record<string, unknown> };
type Handler = (job: JobRow, steps: Step[]) => Promise<HandlerResult>;

type ApptInfo = {
  id: string; reference: string; status: string; version: number; starts_at: Date; ends_at: Date; contact_id: string; lead_id: string | null;
  service: string; service_ar: string | null; branch: string; branch_ar: string | null; timezone: string; language: string;
  whatsapp_wa_id: string | null; email: string | null; preferred_channel: string | null; external_calendar_event_id: string | null; full_name: string;
};

async function loadAppointment(orgId: string, id: string): Promise<ApptInfo | null> {
  const [a] = await withService((tx) => tx<ApptInfo[]>`
    select a.id, a.reference, a.status, a.version, a.starts_at, a.ends_at, a.contact_id, a.lead_id, s.name as service, s.name_ar as service_ar,
      b.name as branch, b.name_ar as branch_ar, b.timezone, c.preferred_language as language, c.whatsapp_wa_id, c.email, c.preferred_channel,
      a.external_calendar_event_id, c.full_name
    from appointments a join services s on s.id = a.service_id join branches b on b.id = a.branch_id join contacts c on c.id = a.contact_id
    where a.id = ${id} and a.organization_id = ${orgId}`);
  return a ?? null;
}

function channelFor(a: { whatsapp_wa_id: string | null; email: string | null; preferred_channel: string | null }): Channel | null {
  if (a.preferred_channel === "EMAIL" && a.email) return "EMAIL";
  if (a.whatsapp_wa_id) return "WHATSAPP";
  if (a.email) return "EMAIL";
  return null;
}

function vars(a: ApptInfo) {
  const ar = a.language === "ar";
  return {
    service: (ar && a.service_ar) || a.service, branch: (ar && a.branch_ar) || a.branch, reference: a.reference,
    datetime: formatSlotLocal(a.starts_at, a.timezone, ar ? "ar" : "en"), first_name: a.full_name.split(" ")[0] ?? "",
  };
}

function sendStep(steps: Step[], name: string, r: OutboundResult) {
  steps.push({ step: name, status: r.status.toLowerCase(), detail: r.status === "BLOCKED" ? r.reason : r.status === "FAILED" ? r.errorCode : r.status === "SENT" ? r.source : undefined });
  if (r.status === "FAILED") throw new HandlerError(r.errorCode, r.retryable);
}

/** Demo fault injection: fail while attempts <= payload.simulateFailures. */
function maybeSimulateFailure(job: JobRow, code: string) {
  const n = Number(job.payload.simulateFailures ?? 0);
  if (n > 0 && job.attempts <= n) throw new ProviderError(code, true, "Simulated provider failure (demo fault injection)");
}

const handlers: Record<string, Handler> = {
  async appointment_confirmation(job, steps) {
    const a = await loadAppointment(job.organization_id, String(job.payload.appointmentId));
    if (!a || a.status !== "CONFIRMED") { steps.push({ step: "verify_active", status: "skipped" }); return { status: "SKIPPED" }; }
    steps.push({ step: "update_crm_pipeline", status: "ok", detail: "lead stage BOOKED (set transactionally at booking)" });
    const channel = channelFor(a);
    if (channel) {
      const r = await sendOutbound({ orgId: job.organization_id, contactId: a.contact_id, channel, kind: "SERVICE_NOTIFICATION", senderType: "SYSTEM", template: { key: "appointment_confirmation", vars: vars(a) }, idempotencyKey: `confirmation:${a.id}:v${a.version}`, correlationId: job.correlation_id });
      sendStep(steps, "queue_confirmation", r);
      await withService((tx) => tx`insert into booking_confirmations (organization_id, appointment_id, channel, status, message_id)
        values (${job.organization_id}, ${a.id}, ${channel}, ${r.status === "SENT" ? "SENT" : "SKIPPED"}, ${r.status === "SENT" ? r.messageId : null})`);
    } else steps.push({ step: "queue_confirmation", status: "skipped", detail: "no reachable channel" });
    steps.push({ step: "schedule_reminders", status: "ok", detail: "24h + 2h reminder jobs scheduled at booking" });
    await withService(async (tx) => {
      const { enqueueJob } = await import("@/features/automations/outbox");
      await enqueueJob(tx, { orgId: job.organization_id, jobType: "calendar_sync", workflowKey: "wf03_booking_confirmation", payload: { appointmentId: a.id, action: "create" }, dedupKey: `calendar_sync:${a.id}:v${a.version}`, correlationId: job.correlation_id });
    });
    steps.push({ step: "trigger_calendar_sync", status: "ok" });
    return { output: { appointment: a.reference } };
  },

  async appointment_reminder(job, steps) {
    const a = await loadAppointment(job.organization_id, String(job.payload.appointmentId));
    if (!a || a.status !== "CONFIRMED") { steps.push({ step: "verify_active", status: "skipped", detail: a?.status ?? "missing" }); return { status: "SKIPPED" }; }
    if (job.payload.version != null && Number(job.payload.version) !== a.version) { steps.push({ step: "verify_version", status: "skipped", detail: "obsolete reminder" }); return { status: "SKIPPED" }; }
    if (a.starts_at.getTime() < Date.now()) { steps.push({ step: "verify_future", status: "skipped" }); return { status: "SKIPPED" }; }
    const channel = channelFor(a);
    if (!channel) { steps.push({ step: "channel", status: "skipped", detail: "no reachable channel" }); return { status: "SKIPPED" }; }
    const r = await sendOutbound({ orgId: job.organization_id, contactId: a.contact_id, channel, kind: "SERVICE_NOTIFICATION", senderType: "SYSTEM", template: { key: "appointment_reminder", vars: vars(a) }, idempotencyKey: `reminder-msg:${a.id}:v${a.version}:${job.payload.offsetHours}h`, correlationId: job.correlation_id });
    sendStep(steps, "send_reminder", r);
    return { status: r.status === "BLOCKED" ? "SKIPPED" : "SUCCEEDED", output: { appointment: a.reference, offsetHours: job.payload.offsetHours } };
  },

  async appointment_rescheduled(job, steps) {
    const a = await loadAppointment(job.organization_id, String(job.payload.appointmentId));
    if (!a) return { status: "SKIPPED" };
    steps.push({ step: "cancel_obsolete_reminders", status: "ok", detail: "done transactionally at reschedule" });
    steps.push({ step: "create_new_reminders", status: "ok" });
    const channel = channelFor(a);
    if (channel) sendStep(steps, "queue_updated_confirmation", await sendOutbound({ orgId: job.organization_id, contactId: a.contact_id, channel, kind: "SERVICE_NOTIFICATION", senderType: "SYSTEM", template: { key: "appointment_rescheduled", vars: vars(a) }, idempotencyKey: `rescheduled:${a.id}:v${a.version}`, correlationId: job.correlation_id }));
    await withService(async (tx) => {
      const { enqueueJob } = await import("@/features/automations/outbox");
      await enqueueJob(tx, { orgId: job.organization_id, jobType: "calendar_sync", workflowKey: "wf05_appointment_rescheduling", payload: { appointmentId: a.id, action: "update" }, dedupKey: `calendar_sync:${a.id}:v${a.version}`, correlationId: job.correlation_id });
    });
    steps.push({ step: "update_external_calendar", status: "queued" });
    return { output: { appointment: a.reference } };
  },

  async appointment_cancelled(job, steps) {
    const a = await loadAppointment(job.organization_id, String(job.payload.appointmentId));
    if (!a) return { status: "SKIPPED" };
    const channel = channelFor(a);
    if (channel) sendStep(steps, "send_cancellation", await sendOutbound({ orgId: job.organization_id, contactId: a.contact_id, channel, kind: "SERVICE_NOTIFICATION", senderType: "SYSTEM", template: { key: "appointment_cancelled", vars: vars(a) }, idempotencyKey: `cancelled:${a.id}`, correlationId: job.correlation_id }));
    if (a.external_calendar_event_id) await getCalendarProvider().cancelEvent(a.external_calendar_event_id);
    steps.push({ step: "cancel_calendar_event", status: a.external_calendar_event_id ? "ok" : "skipped" });
    return { output: { appointment: a.reference } };
  },

  async calendar_sync(job, steps) {
    maybeSimulateFailure(job, "CALENDAR_SYNC_FAILED");
    const id = job.payload.appointmentId ? String(job.payload.appointmentId) : null;
    const a = id ? await loadAppointment(job.organization_id, id) : null;
    if (!a) { steps.push({ step: "load", status: "skipped" }); return { status: "SKIPPED" }; }
    const cal = getCalendarProvider();
    const input = { reference: a.reference, serviceName: a.service, branchName: a.branch, startsAt: a.starts_at, endsAt: a.ends_at, timezone: a.timezone };
    try {
      let externalId = a.external_calendar_event_id;
      if (externalId) await cal.updateEvent(externalId, input);
      else externalId = (await cal.createEvent(input)).externalId;
      await withService((tx) => tx`update appointments set calendar_sync_status = ${cal.mode === "MOCK" ? "SIMULATED" : "SYNCED"}, external_calendar_event_id = ${externalId} where id = ${a.id}`);
      steps.push({ step: "sync_event", status: "ok", detail: cal.mode === "MOCK" ? "simulated" : "provider" });
    } catch (err) {
      await withService((tx) => tx`update appointments set calendar_sync_status = 'FAILED' where id = ${a.id}`);
      throw err;
    }
    return { output: { appointment: a.reference, mode: cal.mode } };
  },

  async crm_sync(job, steps) {
    maybeSimulateFailure(job, "EXTERNAL_CRM_UNAVAILABLE");
    const crm = getCrmProvider();
    const { externalId } = await crm.createLead({ entity: String(job.payload.entity ?? "LEAD") });
    steps.push({ step: "push_record", status: "ok", detail: crm.name });
    return { output: { externalId } };
  },

  async no_show_recovery(job, steps) {
    const a = await loadAppointment(job.organization_id, String(job.payload.appointmentId));
    if (!a || a.status !== "NO_SHOW") return { status: "SKIPPED" };
    await withService((tx) => tx`insert into follow_up_tasks (organization_id, contact_id, appointment_id, lead_id, kind, channel, template_key, title, status, due_at)
      values (${job.organization_id}, ${a.contact_id}, ${a.id}, ${a.lead_id}, 'NO_SHOW_RECOVERY', ${channelFor(a) ?? "PHONE"}, 'no_show_recovery', ${`No-show recovery: ${a.reference}`}, 'SCHEDULED', now())
      on conflict do nothing`);
    steps.push({ step: "create_staff_task", status: "ok" });
    const channel = channelFor(a);
    if (channel) {
      const r = await sendOutbound({ orgId: job.organization_id, contactId: a.contact_id, channel, kind: "FOLLOW_UP", senderType: "SYSTEM", template: { key: "no_show_recovery", vars: vars(a) }, idempotencyKey: `noshow:${a.id}`, correlationId: job.correlation_id });
      sendStep(steps, "offer_reschedule", r);
    }
    return { output: { appointment: a.reference } };
  },

  async handover_notify(job, steps) {
    const handoverId = String(job.payload.handoverId ?? "");
    const result = await withService(async (tx) => {
      const [h] = await tx<{ id: string; conversation_id: string; requires_clinician: boolean; reason: string; status: string; assigned_to: string | null }[]>`
        select id, conversation_id, requires_clinician, reason, status, assigned_to from human_handovers where id = ${handoverId} and organization_id = ${job.organization_id}`;
      if (!h) return null;
      // Least-loaded authorized staff member (clinicians for clinical handovers).
      const roles = h.requires_clinician ? ["CLINICIAN", "MANAGER"] : ["RECEPTIONIST", "AGENT", "MANAGER"];
      const [assignee] = await tx<{ user_id: string }[]>`
        select m.user_id from organization_memberships m
        where m.organization_id = ${job.organization_id} and m.status = 'ACTIVE' and m.role = any (${roles}::text[])
        order by (select count(*) from human_handovers x where x.assigned_to = m.user_id and x.status in ('PENDING','ASSIGNED')), m.created_at limit 1`;
      if (assignee && !h.assigned_to && h.status === "PENDING") {
        await tx`update human_handovers set assigned_to = ${assignee.user_id}, status = 'ASSIGNED', assigned_at = now() where id = ${h.id}`;
        await tx`update conversations set assigned_to = ${assignee.user_id} where id = ${h.conversation_id}`;
        await tx`insert into conversation_assignments (organization_id, conversation_id, assigned_to) values (${job.organization_id}, ${h.conversation_id}, ${assignee.user_id})`;
      }
      await tx`insert into notifications (organization_id, recipient_user_id, recipient_roles, category, title, body, link_path, dedup_key)
        values (${job.organization_id}, ${assignee?.user_id ?? null}, ${h.requires_clinician ? ["OWNER", "ADMIN", "MANAGER", "CLINICIAN"] : ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT"]},
          'HUMAN_HANDOVER', ${h.reason === "URGENT_HEALTH_CONCERN" ? "URGENT: possible health concern" : `Handover: ${h.reason.replaceAll("_", " ").toLowerCase()}`},
          'A conversation needs a staff member.', ${`/inbox/${h.conversation_id}`}, ${`handover:${h.id}`})
        on conflict do nothing`;
      return { assigned: assignee?.user_id ?? null };
    });
    if (!result) return { status: "SKIPPED" };
    steps.push({ step: "pause_ai", status: "ok", detail: "owner_type=HUMAN (set transactionally)" }, { step: "assign_staff", status: result.assigned ? "ok" : "skipped" }, { step: "notify_team", status: "ok" });
    return { output: { assigned: Boolean(result.assigned) } };
  },

  async opt_out_cleanup(job, steps) {
    const contactId = String(job.payload.contactId);
    const n = await withService((tx) => tx`update follow_up_tasks set status = 'CANCELLED', skip_reason = 'Contact opted out', updated_at = now()
      where organization_id = ${job.organization_id} and contact_id = ${contactId} and status in ('SCHEDULED','PENDING_APPROVAL') returning id`);
    steps.push({ step: "update_channel_permissions", status: "ok" }, { step: "cancel_pending_messages", status: "ok", detail: `${n.length} follow-ups cancelled` }, { step: "record_consent_event", status: "ok" });
    return { output: { cancelled: n.length } };
  },

  async knowledge_index(job, steps) {
    const r = await indexDocument(job.organization_id, String(job.payload.documentId ?? job.payload.aggregateId));
    steps.push({ step: "generate_embeddings", status: "ok", detail: `${r.chunks} chunks (${r.space})` }, { step: "archive_outdated_chunks", status: "ok" });
    return { output: r };
  },

  async website_lead_capture(job, steps) {
    const leadId = String(job.payload.leadId ?? job.payload.aggregateId);
    const out = await withService(async (tx) => {
      const [lead] = await tx<{ id: string; contact_id: string; source: string; reference: string }[]>`select id, contact_id, source, reference from leads where id = ${leadId} and organization_id = ${job.organization_id}`;
      if (!lead) return null;
      const [org] = await tx<{ settings: { followUp?: { delaysHours?: number[] } } }[]>`select settings from organizations where id = ${job.organization_id}`;
      const delay = org?.settings.followUp?.delaysHours?.[0] ?? 24;
      await tx`insert into follow_up_tasks (organization_id, lead_id, contact_id, kind, sequence_step, channel, template_key, title, status, due_at)
        values (${job.organization_id}, ${lead.id}, ${lead.contact_id}, 'LEAD_FOLLOW_UP', 1, ${lead.source === "EMAIL" ? "EMAIL" : "WHATSAPP"}, 'consultation_follow_up', 'Consultation follow-up (step 1)', 'SCHEDULED', now() + make_interval(hours => ${delay}))
        on conflict do nothing`;
      await tx`update leads set next_follow_up_at = now() + make_interval(hours => ${delay}) where id = ${lead.id}`;
      await tx`insert into notifications (organization_id, recipient_roles, category, title, body, link_path, dedup_key)
        values (${job.organization_id}, ${["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST"]}, 'NEW_LEAD', ${`New ${lead.source.toLowerCase().replace("_", " ")} lead ${lead.reference}`}, 'Follow-up scheduled automatically.', ${`/leads/${lead.id}`}, ${`lead:${lead.id}`})
        on conflict do nothing`;
      return lead.reference;
    });
    if (!out) return { status: "SKIPPED" };
    steps.push({ step: "normalize_contact", status: "ok" }, { step: "dedupe_contact", status: "ok" }, { step: "apply_attribution", status: "ok" }, { step: "create_follow_up_task", status: "ok" }, { step: "notify_reception", status: "ok" });
    return { output: { lead: out } };
  },

  async follow_up_scan(job, steps) {
    const due = await withService((tx) => tx<Array<{ id: string; lead_id: string | null; contact_id: string; appointment_id: string | null; kind: string; channel: string; template_key: string | null; sequence_step: number; stage: string | null; owner_human: boolean; future_appt: boolean }>>`
      select f.id, f.lead_id, f.contact_id, f.appointment_id, f.kind, f.channel, f.template_key, f.sequence_step, l.stage,
        exists (select 1 from conversations c where c.contact_id = f.contact_id and c.owner_type = 'HUMAN' and c.status not in ('RESOLVED','ARCHIVED')) as owner_human,
        exists (select 1 from appointments a where a.contact_id = f.contact_id and a.starts_at > now() and a.status in ('REQUESTED','PENDING_CONFIRMATION','CONFIRMED')) as future_appt
      from follow_up_tasks f left join leads l on l.id = f.lead_id
      where f.organization_id = ${job.organization_id} and f.status = 'SCHEDULED' and f.due_at <= now() and f.kind in ('LEAD_FOLLOW_UP','NO_SHOW_RECOVERY') and f.channel <> 'PHONE'
      order by f.due_at limit 50`);
    let sent = 0, skipped = 0;
    const [org] = await withService((tx) => tx<{ settings: { followUp?: { delaysHours?: number[]; maxSteps?: number } } }[]>`select settings from organizations where id = ${job.organization_id}`);
    const delays = org?.settings.followUp?.delaysHours ?? [24, 72, 168];
    const maxSteps = org?.settings.followUp?.maxSteps ?? 3;
    for (const f of due) {
      let reason: string | null = null;
      if (f.kind === "LEAD_FOLLOW_UP" && f.stage && !["NEW", "CONTACTED", "QUALIFIED"].includes(f.stage)) reason = "Lead no longer eligible";
      else if (f.future_appt) reason = "Future appointment exists";
      else if (f.owner_human) reason = "Human handling active";
      let result: OutboundResult | null = null;
      if (!reason) {
        result = await sendOutbound({ orgId: job.organization_id, contactId: f.contact_id, channel: f.channel as Channel, kind: "FOLLOW_UP", senderType: "SYSTEM", template: { key: f.template_key ?? "consultation_follow_up", vars: { first_name: "", service: "our services" } }, idempotencyKey: `followup:${f.id}`, correlationId: job.correlation_id });
        if (result.status === "BLOCKED") reason = `Policy: ${result.reason}`;
      }
      await withService(async (tx) => {
        if (reason) {
          await tx`update follow_up_tasks set status = 'SKIPPED', skip_reason = ${reason}, updated_at = now() where id = ${f.id}`;
          skipped++;
          return;
        }
        await tx`update follow_up_tasks set status = 'SENT', completed_at = now(), updated_at = now() where id = ${f.id}`;
        sent++;
        if (f.kind === "LEAD_FOLLOW_UP" && f.lead_id && f.sequence_step < maxSteps) {
          const hrs = delays[f.sequence_step] ?? delays[delays.length - 1] ?? 72;
          await tx`insert into follow_up_tasks (organization_id, lead_id, contact_id, kind, sequence_step, channel, template_key, title, status, due_at)
            values (${job.organization_id}, ${f.lead_id}, ${f.contact_id}, 'LEAD_FOLLOW_UP', ${f.sequence_step + 1}, ${f.channel}, ${f.template_key}, ${`Consultation follow-up (step ${f.sequence_step + 1})`}, 'SCHEDULED', now() + make_interval(hours => ${hrs}))
            on conflict do nothing`;
          await tx`update leads set next_follow_up_at = now() + make_interval(hours => ${hrs}), stage = case when stage = 'NEW' then 'CONTACTED' else stage end where id = ${f.lead_id}`;
        } else if (f.lead_id) await tx`update leads set next_follow_up_at = null where id = ${f.lead_id}`;
      });
    }
    steps.push({ step: "retrieve_eligible", status: "ok", detail: `${due.length} due` }, { step: "send_follow_ups", status: "ok", detail: `${sent} sent, ${skipped} skipped` });
    return { output: { due: due.length, sent, skipped } };
  },

  async daily_summary(job, steps) {
    const [m] = await withService((tx) => tx<{ leads: number; booked: number; handovers: number; failed: number }[]>`
      select (select count(*)::int from leads where organization_id = ${job.organization_id} and created_at > now() - interval '1 day') as leads,
             (select count(*)::int from appointments where organization_id = ${job.organization_id} and created_at > now() - interval '1 day' and status <> 'CANCELLED') as booked,
             (select count(*)::int from human_handovers where organization_id = ${job.organization_id} and status in ('PENDING','ASSIGNED')) as handovers,
             (select count(*)::int from jobs where organization_id = ${job.organization_id} and status in ('FAILED','DEAD_LETTER')) as failed`);
    await withService((tx) => tx`insert into notifications (organization_id, recipient_roles, category, title, body, link_path, dedup_key)
      values (${job.organization_id}, ${["OWNER", "ADMIN", "MANAGER"]}, 'DAILY_SUMMARY', 'Daily operations summary',
        ${`Last 24h: ${m?.leads ?? 0} new leads, ${m?.booked ?? 0} bookings. Open handovers: ${m?.handovers ?? 0}. Failed/dead-letter jobs: ${m?.failed ?? 0}.`}, '/dashboard', ${`summary:${job.dedup_key}`})
      on conflict do nothing`);
    steps.push({ step: "aggregate_metrics", status: "ok" }, { step: "notify_managers", status: "ok" });
    return { output: m ?? {} };
  },

  async retention_purge(job, steps) {
    const r = await purgeExpiredData({ orgId: job.organization_id });
    steps.push({ step: "apply_retention_policy", status: "ok", detail: `${r.webhookEvents} webhook events, ${r.aiInteractions} AI logs, ${r.messagesRedacted} messages redacted, ${r.auditLogs} audit entries` });
    return { output: r };
  },

  async failure_recovery_scan(job, steps) {
    const [r] = await withService((tx) => tx<{ retrying: number; dead: number }[]>`
      select count(*) filter (where status = 'FAILED')::int as retrying, count(*) filter (where status = 'DEAD_LETTER')::int as dead
      from jobs where organization_id = ${job.organization_id}`);
    steps.push({ step: "identify_retryable", status: "ok", detail: `${r?.retrying ?? 0} awaiting backoff` }, { step: "escalate_exhausted", status: "ok", detail: `${r?.dead ?? 0} in dead-letter` });
    return { output: r ?? {} };
  },
};

export function getHandler(jobType: string): Handler | undefined {
  return handlers[jobType];
}

export const JOB_TYPES = Object.keys(handlers);
