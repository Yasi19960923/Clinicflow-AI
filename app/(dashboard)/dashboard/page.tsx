import Link from "next/link";
import { AlertTriangle, CalendarCheck, Clock, Headset, Inbox, ListTodo, Sparkles, Target, TrendingUp, Users } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { pct } from "@/lib/utils";
import { getBreakdowns, getKpis, getSeries, rangeFromPreset } from "@/features/analytics/queries";
import { PageHeader, StatusBadge, formatDateTime, relativeTime, EmptyState } from "@/components/shared/page";
import { FilterBar } from "@/components/shared/filters";
import { Kpi } from "@/components/shared/kpi";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BarList, ChartFrame, ColumnChart, SERIES, SplitBar, TrendChart } from "@/components/charts/charts";

export const metadata = { title: "Dashboard" };

function duration(seconds: number | null) {
  if (seconds == null) return "—";
  if (seconds < 90) return `${Math.round(seconds)}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePage();
  const range = rangeFromPreset(sp.range, new Date(), { from: sp.from, to: sp.to });
  const filters = { from: range.from, to: range.to, branchId: sp.branch && /^[0-9a-f-]{36}$/.test(sp.branch) ? sp.branch : null, channel: sp.channel ?? null, category: sp.category ?? null };
  const data = await withUser(ctx.userId, async (tx) => {
    const [kpis, series, breakdowns, branches, upcoming, handovers, failures, activity, isSynthetic] = await Promise.all([
      getKpis(tx, ctx.orgId, filters),
      getSeries(tx, ctx.orgId, filters),
      getBreakdowns(tx, ctx.orgId, filters),
      tx<{ id: string; name: string }[]>`select id, name from branches where organization_id = ${ctx.orgId} order by name`,
      tx<Array<{ id: string; reference: string; starts_at: Date; status: string; contact: string; service: string; branch: string }>>`
        select a.id, a.reference, a.starts_at, a.status, c.full_name as contact, s.name as service, b.name as branch
        from appointments a join contacts c on c.id = a.contact_id join services s on s.id = a.service_id join branches b on b.id = a.branch_id
        where a.organization_id = ${ctx.orgId} and a.starts_at > now() and a.status in ('REQUESTED','PENDING_CONFIRMATION','CONFIRMED') order by a.starts_at limit 6`,
      tx<Array<{ id: string; conversation_id: string; reason: string; priority: string; created_at: Date; contact: string }>>`
        select h.id, h.conversation_id, h.reason, h.priority, h.created_at, c.full_name as contact from human_handovers h
        join conversations cv on cv.id = h.conversation_id join contacts c on c.id = cv.contact_id
        where h.organization_id = ${ctx.orgId} and h.status in ('PENDING','ASSIGNED') order by (h.priority = 'URGENT') desc, h.created_at limit 6`,
      tx<Array<{ id: string; job_type: string; status: string; last_error_code: string | null; updated_at: Date }>>`
        select id, job_type, status, last_error_code, updated_at from jobs where organization_id = ${ctx.orgId} and status in ('FAILED','DEAD_LETTER') order by updated_at desc limit 5`,
      tx<Array<{ lead_id: string; to_stage: string; created_at: Date; contact: string; reference: string; change_source: string }>>`
        select h.lead_id, h.to_stage, h.created_at, c.full_name as contact, l.reference, h.change_source from lead_stage_history h
        join leads l on l.id = h.lead_id join contacts c on c.id = l.contact_id where h.organization_id = ${ctx.orgId} order by h.created_at desc limit 8`,
      tx<{ synthetic: boolean }[]>`select exists (select 1 from contacts where organization_id = ${ctx.orgId} and is_synthetic) as synthetic`,
    ]);
    return { kpis, series, breakdowns, branches, upcoming, handovers, failures, activity, synthetic: isSynthetic[0]?.synthetic ?? false };
  });
  const { kpis } = data;
  const trend = data.series.map((s) => ({ label: s.day.slice(5), leads: s.leads, appointments: s.appointments }));

  return (
    <div className="mx-auto max-w-7xl">
      {sp.denied === "1" && <p role="alert" className="mb-4 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning">You don&apos;t have permission to open that page with your current role.</p>}
      <PageHeader title="Dashboard" description={`${ctx.org.organizationName} · ${formatDateTime(range.from, "en", { dateStyle: "medium" })} – ${formatDateTime(range.to, "en", { dateStyle: "medium" })} (Asia/Dubai)`} synthetic={data.synthetic} />
      <FilterBar branches={data.branches.map((b) => ({ value: b.id, label: b.name }))} />

      <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Total leads" value={kpis.totalLeads} icon={<Users />} hint="Created in range" />
        <Kpi label="New leads today" value={kpis.newLeadsToday} icon={<TrendingUp />} />
        <Kpi label="Qualified leads" value={kpis.qualifiedLeads} icon={<Target />} hint="Reached QUALIFIED" />
        <Kpi label="Appointments booked" value={kpis.appointmentsBooked} icon={<CalendarCheck />} hint="Created in range, not cancelled" />
        <Kpi label="Completed appointments" value={kpis.completedAppointments} icon={<CalendarCheck />} />
        <Kpi label="Pending follow-ups" value={kpis.pendingFollowUps} icon={<ListTodo />} />
        <Kpi label="Unread conversations" value={kpis.unreadConversations} icon={<Inbox />} />
        <Kpi label="AI-resolved conversations" value={kpis.aiResolved} icon={<Sparkles />} hint={`AI resolution rate ${pct(kpis.aiResolutionRate)}`} />
        <Kpi label="Avg first response" value={duration(kpis.avgFirstResponseSeconds)} icon={<Clock />} />
        <Kpi label="Lead → booking" value={pct(kpis.leadToBookingConversion)} icon={<Target />} hint="Distinct leads in cohort" />
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardContent className="pt-4">
          <ChartFrame title="Leads and bookings per day" description="Daily counts, Asia/Dubai calendar days" legend={[{ label: "Leads", color: SERIES[0]! }, { label: "Appointments booked", color: SERIES[2]! }]}
            table={{ columns: ["Day", "Leads", "Appointments"], rows: data.series.map((s) => [s.day, s.leads, s.appointments]) }}>
            <TrendChart data={trend} series={[{ key: "leads", label: "Leads", color: SERIES[0]! }, { key: "appointments", label: "Appointments booked", color: SERIES[2]! }]} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <ChartFrame title="Conversion funnel" description="Leads in cohort that reached each stage" table={{ columns: ["Stage", "Leads"], rows: data.breakdowns.funnel.map((f) => [f.label, f.value]) }}>
            <BarList data={data.breakdowns.funnel} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <ChartFrame title="Leads by source" table={{ columns: ["Source", "Leads"], rows: data.breakdowns.bySource.map((f) => [f.label, f.value]) }}>
            <BarList data={data.breakdowns.bySource} color={SERIES[2]} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <ChartFrame title="Appointments by service" table={{ columns: ["Service", "Appointments"], rows: data.breakdowns.byService.map((f) => [f.label, f.value]) }}>
            <BarList data={data.breakdowns.byService} color={SERIES[0]} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4 space-y-5">
          <ChartFrame title="Appointment status" table={{ columns: ["Status", "Appointments"], rows: data.breakdowns.apptStatus.map((f) => [f.label, f.value]) }}>
            <ColumnChart data={data.breakdowns.apptStatus.map((s) => ({ label: s.label.replace("_", " ").slice(0, 10), value: s.value }))} height={160} />
          </ChartFrame>
          <ChartFrame title="AI vs human resolution" table={{ columns: ["Outcome", "Conversations"], rows: data.breakdowns.outcomes.map((f) => [f.label, f.value]) }}>
            <SplitBar parts={["AI resolved", "Human resolved"].map((l, i) => ({ label: l, value: data.breakdowns.outcomes.find((o) => o.label === l)?.value ?? 0, color: SERIES[i === 0 ? 0 : 2]! }))} />
          </ChartFrame>
          <p className="text-xs text-muted-foreground">Automation success rate: <span className="font-medium text-foreground">{pct(kpis.automationSuccessRate)}</span> (succeeded ÷ terminal executions)</p>
        </CardContent></Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Upcoming appointments</CardTitle><Link href="/calendar" className="text-xs text-primary hover:underline">Calendar</Link></CardHeader>
          <CardContent>
            {data.upcoming.length === 0 ? <EmptyState title="No upcoming appointments" /> : (
              <ul className="divide-y divide-border">
                {data.upcoming.map((a) => (
                  <li key={a.id}><Link href={`/appointments/${a.id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:text-primary">
                    <span className="min-w-0"><span className="block truncate font-medium">{a.contact}</span><span className="block truncate text-xs text-muted-foreground">{a.service} · {a.branch}</span></span>
                    <span className="shrink-0 text-end text-xs"><span className="block">{formatDateTime(a.starts_at, "en", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</span><StatusBadge value={a.status} /></span>
                  </Link></li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><Headset className="size-4" />Pending human handovers</CardTitle><Link href="/handover" className="text-xs text-primary hover:underline">Queue</Link></CardHeader>
          <CardContent>
            {data.handovers.length === 0 ? <EmptyState title="No pending handovers" /> : (
              <ul className="divide-y divide-border">
                {data.handovers.map((h) => (
                  <li key={h.id}><Link href={`/inbox/${h.conversation_id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:text-primary">
                    <span className="min-w-0"><span className="block truncate font-medium">{h.contact}</span><span className="block text-xs text-muted-foreground">{h.reason.replaceAll("_", " ").toLowerCase()} · {relativeTime(h.created_at)}</span></span>
                    <StatusBadge value={h.priority} />
                  </Link></li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-warning" />Failed automation alerts</CardTitle><Link href="/automations" className="text-xs text-primary hover:underline">Automations</Link></CardHeader>
          <CardContent>
            {data.failures.length === 0 ? <EmptyState title="No failed jobs" /> : (
              <ul className="divide-y divide-border">
                {data.failures.map((j) => (
                  <li key={j.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0"><span className="block truncate font-medium">{j.job_type.replaceAll("_", " ")}</span><span className="block text-xs text-muted-foreground">{j.last_error_code ?? "error"} · {relativeTime(j.updated_at)}</span></span>
                    <StatusBadge value={j.status} />
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Recent activity</p>
              <ul className="space-y-1.5 text-xs">
                {data.activity.map((a, i) => (
                  <li key={i}><Link href={`/leads/${a.lead_id}`} className="hover:text-primary">{a.contact} → <StatusBadge value={a.to_stage} /> <span className="text-muted-foreground">by {a.change_source.toLowerCase()} · {relativeTime(a.created_at)}</span></Link></li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
