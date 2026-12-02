import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { AlertTriangle, CalendarCheck, Clock, Headset, Inbox, ListTodo, Sparkles, Target, TrendingUp, Users } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { pct } from "@/lib/utils";
import { asUiLocale, enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { getBreakdowns, getKpis, getSeries, rangeFromPreset } from "@/features/analytics/queries";
import { PageHeader, StatusBadge, formatDateTime, relativeTime, EmptyState } from "@/components/shared/page";
import { FilterBar } from "@/components/shared/filters";
import { Kpi } from "@/components/shared/kpi";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BarList, ChartFrame, ColumnChart, SERIES, SplitBar, TrendChart } from "@/components/charts/charts";

export async function generateMetadata() {
  return { title: (await getTranslations("dashboard"))("title") };
}

function duration(seconds: number | null, t: (k: string, v: Record<string, string | number>) => string) {
  if (seconds == null) return "—";
  if (seconds < 90) return t("durationSeconds", { n: Math.round(seconds) });
  if (seconds < 5400) return t("durationMinutes", { n: Math.round(seconds / 60) });
  return t("durationHours", { n: (seconds / 3600).toFixed(1) });
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePage();
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("dashboard");
  const te = await getTranslations("errors");
  const label = enumLabeler(await getTranslations("enums"));
  const status = statusLabeler(await getTranslations("status"));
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
  const funnel = data.breakdowns.funnel.map((f) => ({ label: status(f.label), value: f.value }));
  const bySource = data.breakdowns.bySource.map((f) => ({ label: label("source", f.label), value: f.value }));
  const apptStatus = data.breakdowns.apptStatus.map((f) => ({ label: status(f.label), value: f.value }));

  return (
    <div className="mx-auto max-w-7xl">
      {sp.denied === "1" && <p role="alert" className="mb-4 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning">{te("denied")}</p>}
      <PageHeader title={t("title")} description={t("rangeDescription", { org: ctx.org.organizationName, from: formatDateTime(range.from, locale, { dateStyle: "medium" }), to: formatDateTime(range.to, locale, { dateStyle: "medium" }) })} synthetic={data.synthetic} />
      <FilterBar branches={data.branches.map((b) => ({ value: b.id, label: b.name }))} />

      <section aria-label={t("keyMetrics")} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi label={t("kpiTotalLeads")} value={kpis.totalLeads} icon={<Users />} hint={t("kpiTotalLeadsHint")} />
        <Kpi label={t("kpiNewToday")} value={kpis.newLeadsToday} icon={<TrendingUp />} />
        <Kpi label={t("kpiQualified")} value={kpis.qualifiedLeads} icon={<Target />} hint={t("kpiQualifiedHint")} />
        <Kpi label={t("kpiBooked")} value={kpis.appointmentsBooked} icon={<CalendarCheck />} hint={t("kpiBookedHint")} />
        <Kpi label={t("kpiCompleted")} value={kpis.completedAppointments} icon={<CalendarCheck />} />
        <Kpi label={t("kpiFollowUps")} value={kpis.pendingFollowUps} icon={<ListTodo />} />
        <Kpi label={t("kpiUnread")} value={kpis.unreadConversations} icon={<Inbox />} />
        <Kpi label={t("kpiAiResolved")} value={kpis.aiResolved} icon={<Sparkles />} hint={t("kpiAiResolvedHint", { rate: pct(kpis.aiResolutionRate) })} />
        <Kpi label={t("kpiFirstResponse")} value={duration(kpis.avgFirstResponseSeconds, t)} icon={<Clock />} />
        <Kpi label={t("kpiConversion")} value={pct(kpis.leadToBookingConversion)} icon={<Target />} hint={t("kpiConversionHint")} />
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardContent className="pt-4">
          <ChartFrame title={t("chartTrend")} description={t("chartTrendDescription")} legend={[{ label: t("leads"), color: SERIES[0]! }, { label: t("appointmentsBooked"), color: SERIES[2]! }]}
            table={{ columns: [t("day"), t("leads"), t("appointments")], rows: data.series.map((s) => [s.day, s.leads, s.appointments]) }}>
            <TrendChart data={trend} series={[{ key: "leads", label: t("leads"), color: SERIES[0]! }, { key: "appointments", label: t("appointmentsBooked"), color: SERIES[2]! }]} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <ChartFrame title={t("chartFunnel")} description={t("chartFunnelDescription")} table={{ columns: [t("stage"), t("leads")], rows: funnel.map((f) => [f.label, f.value]) }}>
            <BarList data={funnel} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <ChartFrame title={t("chartSource")} table={{ columns: [t("source"), t("leads")], rows: bySource.map((f) => [f.label, f.value]) }}>
            <BarList data={bySource} color={SERIES[2]} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4">
          <ChartFrame title={t("chartService")} table={{ columns: [t("service"), t("appointments")], rows: data.breakdowns.byService.map((f) => [f.label, f.value]) }}>
            <BarList data={data.breakdowns.byService} color={SERIES[0]} />
          </ChartFrame>
        </CardContent></Card>
        <Card><CardContent className="pt-4 space-y-5">
          <ChartFrame title={t("chartApptStatus")} table={{ columns: [t("status"), t("appointments")], rows: apptStatus.map((f) => [f.label, f.value]) }}>
            <ColumnChart data={apptStatus.map((s) => ({ label: s.label.slice(0, 12), value: s.value }))} height={160} />
          </ChartFrame>
          <ChartFrame title={t("chartResolution")} table={{ columns: [t("outcome"), t("conversations")], rows: data.breakdowns.outcomes.map((f) => [label("outcome", f.label), f.value]) }}>
            <SplitBar parts={["AI resolved", "Human resolved"].map((l, i) => ({ label: label("outcome", l), value: data.breakdowns.outcomes.find((o) => o.label === l)?.value ?? 0, color: SERIES[i === 0 ? 0 : 2]! }))} />
          </ChartFrame>
          <p className="text-xs text-muted-foreground">{t("automationSuccess")} <span className="font-medium text-foreground">{pct(kpis.automationSuccessRate)}</span> {t("automationSuccessHint")}</p>
        </CardContent></Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>{t("upcoming")}</CardTitle><Link href="/calendar" className="text-xs text-primary hover:underline">{t("calendarLink")}</Link></CardHeader>
          <CardContent>
            {data.upcoming.length === 0 ? <EmptyState title={t("noUpcoming")} /> : (
              <ul className="divide-y divide-border">
                {data.upcoming.map((a) => (
                  <li key={a.id}><Link href={`/appointments/${a.id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:text-primary">
                    <span className="min-w-0"><span className="block truncate font-medium">{a.contact}</span><span className="block truncate text-xs text-muted-foreground">{a.service} · {a.branch}</span></span>
                    <span className="shrink-0 text-end text-xs"><span className="block">{formatDateTime(a.starts_at, locale, { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</span><StatusBadge value={a.status} /></span>
                  </Link></li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><Headset className="size-4" />{t("pendingHandovers")}</CardTitle><Link href="/handover" className="text-xs text-primary hover:underline">{t("queueLink")}</Link></CardHeader>
          <CardContent>
            {data.handovers.length === 0 ? <EmptyState title={t("noHandovers")} /> : (
              <ul className="divide-y divide-border">
                {data.handovers.map((h) => (
                  <li key={h.id}><Link href={`/inbox/${h.conversation_id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:text-primary">
                    <span className="min-w-0"><span className="block truncate font-medium">{h.contact}</span><span className="block text-xs text-muted-foreground">{label("handoverReason", h.reason)} · {relativeTime(h.created_at, locale)}</span></span>
                    <StatusBadge value={h.priority} />
                  </Link></li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-warning" />{t("failedAlerts")}</CardTitle><Link href="/automations" className="text-xs text-primary hover:underline">{t("automationsLink")}</Link></CardHeader>
          <CardContent>
            {data.failures.length === 0 ? <EmptyState title={t("noFailures")} /> : (
              <ul className="divide-y divide-border">
                {data.failures.map((j) => (
                  <li key={j.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0"><span className="block truncate font-medium">{label("jobType", j.job_type)}</span><span className="block text-xs text-muted-foreground"><span dir="ltr">{j.last_error_code ?? "error"}</span> · {relativeTime(j.updated_at, locale)}</span></span>
                    <StatusBadge value={j.status} />
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4">
              <p className="mb-2 text-xs font-medium text-muted-foreground">{t("recentActivity")}</p>
              <ul className="space-y-1.5 text-xs">
                {data.activity.map((a, i) => (
                  <li key={i}><Link href={`/leads/${a.lead_id}`} className="hover:text-primary">{a.contact} <span aria-hidden className="rtl:-scale-x-100 inline-block">→</span> <StatusBadge value={a.to_stage} /> <span className="text-muted-foreground">{t("activityBy", { source: label("changeSource", a.change_source), time: relativeTime(a.created_at, locale) })}</span></Link></li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
