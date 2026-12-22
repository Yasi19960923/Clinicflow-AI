/**
 * Analytics queries — every number is computed from database records under the
 * caller's RLS context. Metric definitions (also in docs/api.md):
 *
 *  lead_to_booking_conversion = distinct leads created in range that have an appointment which reached CONFIRMED
 *                               (CONFIRMED/CHECKED_IN/COMPLETED/NO_SHOW) / distinct non-archived leads created in range
 *  no_show_rate               = NO_SHOW / (COMPLETED + NO_SHOW), appointments starting in range
 *  cancellation_rate          = CANCELLED / all appointments starting in range
 *  ai_resolution_rate         = conversations resolved without human handling / all resolved conversations (resolved in range)
 *  automation_success_rate    = SUCCEEDED / (SUCCEEDED + FAILED) terminal executions started in range (SKIPPED and RUNNING excluded)
 *  first_response_time        = conversation.first_response_at - first inbound message time, conversations created in range
 *  handover_rate              = conversations with a handover / conversations created in range
 * Empty denominators return null (rendered as "—").
 */
import { orgLedgerCostMicroUsd } from "@/features/ai-budget/usage";
import type { Tx } from "@/lib/db";
import { safeDivide } from "@/lib/utils";

export type AnalyticsFilters = { from: Date; to: Date; branchId?: string | null; channel?: string | null; category?: string | null };

const CONFIRMED_LIKE = ["CONFIRMED", "CHECKED_IN", "COMPLETED", "NO_SHOW"];

export function rangeFromPreset(preset: string | undefined, now = new Date(), custom?: { from?: string; to?: string }): { from: Date; to: Date; preset: string } {
  const end = new Date(now);
  const dayStart = (d: Date) => {
    const local = new Date(d.getTime() + 4 * 3_600_000);
    return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 4 * 3_600_000);
  };
  if (preset === "custom" && custom?.from && custom?.to) {
    const from = new Date(`${custom.from}T00:00:00+04:00`);
    const to = new Date(`${custom.to}T23:59:59+04:00`);
    if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && from <= to) return { from, to, preset };
  }
  switch (preset) {
    case "today": return { from: dayStart(now), to: end, preset };
    case "7d": return { from: new Date(dayStart(now).getTime() - 6 * 86_400_000), to: end, preset };
    case "90d": return { from: new Date(dayStart(now).getTime() - 89 * 86_400_000), to: end, preset };
    default: return { from: new Date(dayStart(now).getTime() - 29 * 86_400_000), to: end, preset: "30d" };
  }
}

export async function getKpis(tx: Tx, orgId: string, f: AnalyticsFilters) {
  const b = f.branchId ?? null, ch = f.channel ?? null, cat = f.category ?? null;
  const [k] = await tx<Array<Record<string, number | null>>>`
    with lead_cohort as (
      select l.* from leads l left join services s on s.id = l.service_id
      where l.organization_id = ${orgId} and l.archived_at is null and l.created_at between ${f.from} and ${f.to}
        and (${b}::uuid is null or l.branch_id = ${b}::uuid) and (${ch}::text is null or l.source = ${ch}) and (${cat}::text is null or s.category = ${cat})
    ),
    appt as (
      select a.* from appointments a join services s on s.id = a.service_id
      where a.organization_id = ${orgId} and (${b}::uuid is null or a.branch_id = ${b}::uuid) and (${cat}::text is null or s.category = ${cat})
    ),
    conv as (
      select c.* from conversations c where c.organization_id = ${orgId} and (${ch}::text is null or c.channel = ${ch})
    )
    select
      (select count(*) from lead_cohort)::int as total_leads,
      (select count(*) from lead_cohort where created_at >= date_trunc('day', now() at time zone 'Asia/Dubai') at time zone 'Asia/Dubai')::int as new_leads_today,
      (select count(distinct h.lead_id) from lead_stage_history h join lead_cohort lc on lc.id = h.lead_id where h.to_stage = 'QUALIFIED')::int as qualified_leads,
      (select count(*) from appt where created_at between ${f.from} and ${f.to} and status <> 'CANCELLED')::int as appointments_booked,
      (select count(*) from appt where starts_at between ${f.from} and ${f.to} and status = 'COMPLETED')::int as completed_appointments,
      (select count(*) from follow_up_tasks where organization_id = ${orgId} and status in ('SCHEDULED','PENDING_APPROVAL'))::int as pending_follow_ups,
      (select count(*) from conv where unread_count > 0 and status not in ('RESOLVED','ARCHIVED'))::int as unread_conversations,
      (select count(*) from conv where resolved_at between ${f.from} and ${f.to} and resolved_by_ai)::int as ai_resolved,
      (select count(*) from conv where resolved_at between ${f.from} and ${f.to})::int as resolved_total,
      (select extract(epoch from avg(c.first_response_at - fm.first_in)) from conv c
         join lateral (select min(m.created_at) as first_in from messages m where m.conversation_id = c.id and m.direction = 'INBOUND') fm on true
         where c.created_at between ${f.from} and ${f.to} and c.first_response_at is not null and fm.first_in is not null and c.first_response_at >= fm.first_in)::float as avg_first_response_seconds,
      (select count(distinct lc.id) from lead_cohort lc join appointments a on a.lead_id = lc.id and a.status = any (${CONFIRMED_LIKE}::text[]))::int as converted_leads,
      (select count(*) from appt where starts_at between ${f.from} and ${f.to} and status = 'NO_SHOW')::int as no_shows,
      (select count(*) from appt where starts_at between ${f.from} and ${f.to} and status in ('COMPLETED','NO_SHOW'))::int as attended_or_no_show,
      (select count(*) from appt where starts_at between ${f.from} and ${f.to} and status = 'CANCELLED')::int as cancelled,
      (select count(*) from appt where starts_at between ${f.from} and ${f.to})::int as appts_in_range,
      (select count(*) from automation_executions where organization_id = ${orgId} and started_at between ${f.from} and ${f.to} and status = 'SUCCEEDED')::int as exec_succeeded,
      (select count(*) from automation_executions where organization_id = ${orgId} and started_at between ${f.from} and ${f.to} and status = 'FAILED')::int as exec_failed,
      (select count(*) from conv where created_at between ${f.from} and ${f.to})::int as conversations_created,
      (select count(distinct h.conversation_id) from human_handovers h join conv c on c.id = h.conversation_id where c.created_at between ${f.from} and ${f.to})::int as conversations_with_handover`;
  const n = (key: string) => Number(k?.[key] ?? 0);
  return {
    totalLeads: n("total_leads"),
    newLeadsToday: n("new_leads_today"),
    qualifiedLeads: n("qualified_leads"),
    appointmentsBooked: n("appointments_booked"),
    completedAppointments: n("completed_appointments"),
    pendingFollowUps: n("pending_follow_ups"),
    unreadConversations: n("unread_conversations"),
    aiResolved: n("ai_resolved"),
    avgFirstResponseSeconds: k?.avg_first_response_seconds == null ? null : Number(k.avg_first_response_seconds),
    leadToBookingConversion: safeDivide(n("converted_leads"), n("total_leads")),
    noShowRate: safeDivide(n("no_shows"), n("attended_or_no_show")),
    cancellationRate: safeDivide(n("cancelled"), n("appts_in_range")),
    aiResolutionRate: safeDivide(n("ai_resolved"), n("resolved_total")),
    automationSuccessRate: safeDivide(n("exec_succeeded"), n("exec_succeeded") + n("exec_failed")),
    handoverRate: safeDivide(n("conversations_with_handover"), n("conversations_created")),
    raw: k ?? {},
  };
}

export async function getSeries(tx: Tx, orgId: string, f: AnalyticsFilters) {
  const b = f.branchId ?? null, ch = f.channel ?? null;
  return tx<Array<{ day: string; leads: number; appointments: number }>>`
    with days as (
      select generate_series(date_trunc('day', ${f.from}::timestamptz at time zone 'Asia/Dubai'), date_trunc('day', ${f.to}::timestamptz at time zone 'Asia/Dubai'), interval '1 day')::date as day
    )
    select to_char(d.day, 'YYYY-MM-DD') as day,
      (select count(*) from leads l where l.organization_id = ${orgId} and l.archived_at is null and (l.created_at at time zone 'Asia/Dubai')::date = d.day
         and (${b}::uuid is null or l.branch_id = ${b}::uuid) and (${ch}::text is null or l.source = ${ch}))::int as leads,
      (select count(*) from appointments a where a.organization_id = ${orgId} and a.status <> 'CANCELLED' and (a.created_at at time zone 'Asia/Dubai')::date = d.day
         and (${b}::uuid is null or a.branch_id = ${b}::uuid))::int as appointments
    from days d order by d.day`;
}

export async function getBreakdowns(tx: Tx, orgId: string, f: AnalyticsFilters) {
  const b = f.branchId ?? null, ch = f.channel ?? null;
  const [bySource, byService, apptStatus, funnel, outcomes, followUps] = await Promise.all([
    tx<Array<{ label: string; value: number }>>`select source as label, count(*)::int as value from leads where organization_id = ${orgId} and archived_at is null
      and created_at between ${f.from} and ${f.to} and (${b}::uuid is null or branch_id = ${b}::uuid) and (${ch}::text is null or source = ${ch}) group by source order by value desc`,
    tx<Array<{ label: string; value: number }>>`select s.name as label, count(*)::int as value from appointments a join services s on s.id = a.service_id
      where a.organization_id = ${orgId} and a.starts_at between ${f.from} and ${f.to} and a.status <> 'CANCELLED' and (${b}::uuid is null or a.branch_id = ${b}::uuid)
      group by s.name order by value desc limit 10`,
    tx<Array<{ label: string; value: number }>>`select status as label, count(*)::int as value from appointments where organization_id = ${orgId}
      and starts_at between ${f.from} and ${f.to} and (${b}::uuid is null or branch_id = ${b}::uuid) group by status order by value desc`,
    tx<Array<{ label: string; value: number }>>`
      with cohort as (select id from leads where organization_id = ${orgId} and archived_at is null and created_at between ${f.from} and ${f.to}
        and (${b}::uuid is null or branch_id = ${b}::uuid) and (${ch}::text is null or source = ${ch}))
      select st.label, (select count(distinct h.lead_id) from lead_stage_history h join cohort c on c.id = h.lead_id where h.to_stage = any (st.stages))::int as value
      from (values (1, 'NEW', array['NEW']), (2, 'CONTACTED', array['CONTACTED']), (3, 'QUALIFIED', array['QUALIFIED']), (4, 'APPOINTMENT_REQUESTED', array['APPOINTMENT_REQUESTED']),
                   (5, 'BOOKED', array['BOOKED']), (6, 'ATTENDED', array['ATTENDED']), (7, 'CONVERTED', array['CONVERTED'])) as st(ord, label, stages)
      order by st.ord`,
    tx<Array<{ label: string; value: number }>>`select case when resolved_by_ai then 'AI resolved' else 'Human resolved' end as label, count(*)::int as value
      from conversations where organization_id = ${orgId} and resolved_at between ${f.from} and ${f.to} and (${ch}::text is null or channel = ${ch}) group by 1`,
    tx<Array<{ label: string; value: number }>>`select status as label, count(*)::int as value from follow_up_tasks where organization_id = ${orgId}
      and due_at between ${f.from} and ${f.to}::timestamptz + interval '30 days' group by status order by value desc`,
  ]);
  return { bySource, byService, apptStatus, funnel, outcomes, followUps };
}

export async function getAutomationStats(tx: Tx, orgId: string, f: AnalyticsFilters) {
  return tx<Array<{ key: string; name: string; succeeded: number; failed: number; skipped: number }>>`
    select w.key, w.name,
      count(e.*) filter (where e.status = 'SUCCEEDED')::int as succeeded,
      count(e.*) filter (where e.status = 'FAILED')::int as failed,
      count(e.*) filter (where e.status = 'SKIPPED')::int as skipped
    from automation_workflows w left join automation_executions e on e.workflow_id = w.id and e.started_at between ${f.from} and ${f.to}
    where w.organization_id = ${orgId} group by w.key, w.name order by w.key`;
}

export async function getAiStats(tx: Tx, orgId: string, f: AnalyticsFilters) {
  const [s] = await tx<Array<Record<string, number | null>>>`
    select count(*)::int as requests,
      count(*) filter (where outcome = 'REPLIED')::int as replied,
      count(*) filter (where outcome = 'HANDOVER')::int as handovers,
      count(*) filter (where outcome in ('REFUSED','BLOCKED_BY_POLICY'))::int as refusals,
      count(*) filter (where outcome = 'ERROR')::int as errors,
      count(*) filter (where outcome = 'BUDGET_EXCEEDED')::int as budget_exceeded,
      avg(latency_ms)::float as avg_latency_ms,
      count(*) filter (where retrieval_hits = 0 and intent in ('clinic_information','unknown'))::int as retrieval_misses,
      (select count(*) from ai_interactions i, jsonb_array_elements(i.tool_calls) t where i.organization_id = ${orgId} and i.created_at between ${f.from} and ${f.to} and (t->>'ok')::boolean = false)::int as tool_failures,
      (select coalesce(sum(input_tokens + output_tokens), 0) from ai_usage_events where organization_id = ${orgId} and created_at between ${f.from} and ${f.to})::int as tokens,
      0::float as cost_micro_usd
    from ai_interactions where organization_id = ${orgId} and created_at between ${f.from} and ${f.to} and not is_playground`;
  // Cost comes from the authoritative spend ledger (every paid request, including ones ai_usage_events can miss);
  // tokens above stay the per-interaction activity log, which also counts mock usage.
  return { ...(s ?? {}), cost_micro_usd: await orgLedgerCostMicroUsd(orgId, f.from, f.to) };
}
