import { Download } from "lucide-react";
import { requireAuth } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { pct, safeDivide } from "@/lib/utils";
import { getAiStats, getAutomationStats, getBreakdowns, getKpis, getSeries, rangeFromPreset } from "@/features/analytics/queries";
import { PageHeader, StatusBadge, formatDateTime } from "@/components/shared/page";
import { FilterBar } from "@/components/shared/filters";
import { Kpi } from "@/components/shared/kpi";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/shared/print-button";
import { BarList, ChartFrame, SERIES, TrendChart } from "@/components/charts/charts";

export const metadata = { title: "Analytics" };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requireAuth("analytics:view");
  const r = rangeFromPreset(sp.range, new Date(), { from: sp.from, to: sp.to });
  const f = { from: r.from, to: r.to, branchId: sp.branch && /^[0-9a-f-]{36}$/.test(sp.branch) ? sp.branch : null, channel: sp.channel ?? null, category: sp.category ?? null };
  const d = await withUser(ctx.userId, async (tx) => {
    const [kpis, series, br, automation, ai, branches, integrations, synthetic] = await Promise.all([
      getKpis(tx, ctx.orgId, f), getSeries(tx, ctx.orgId, f), getBreakdowns(tx, ctx.orgId, f), getAutomationStats(tx, ctx.orgId, f), can(ctx.role, "ai:monitor") ? getAiStats(tx, ctx.orgId, f) : Promise.resolve({} as Record<string, number | null>),
      tx<{ id: string; name: string }[]>`select id, name from branches where organization_id = ${ctx.orgId} order by name`,
      can(ctx.role, "integrations:view") ? tx<Array<{ provider: string; status: string; mode: string }>>`select provider, status, mode from integration_connections where organization_id = ${ctx.orgId} order by provider` : Promise.resolve([]),
      tx<{ s: boolean }[]>`select exists (select 1 from contacts where organization_id = ${ctx.orgId} and is_synthetic) as s`,
    ]);
    return { kpis, series, br, automation, ai, branches, integrations, synthetic: synthetic[0]?.s ?? false };
  });
  const k = d.kpis;
  const exportQs = new URLSearchParams(Object.entries({ ...sp, format: "csv" }).filter(([, v]) => v) as [string, string][]).toString();
  const ai = d.ai as Record<string, number | null>;
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Analytics & reporting" description={`${formatDateTime(r.from, "en", { dateStyle: "medium" })} – ${formatDateTime(r.to, "en", { dateStyle: "medium" })}. Derived from database records; seeded values are synthetic, not real business results.`} synthetic={d.synthetic}
        actions={<>{can(ctx.role, "analytics:export") && <Button variant="outline" asChild><a href={`/api/analytics?${exportQs}`} download><Download />Export CSV</a></Button>}<PrintButton /></>} />
      <FilterBar branches={d.branches.map((b) => ({ value: b.id, label: b.name }))} />
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Rates">
        <Kpi label="Lead → booking conversion" value={pct(k.leadToBookingConversion)} hint="Distinct cohort leads with a confirmed booking ÷ cohort leads" />
        <Kpi label="No-show rate" value={pct(k.noShowRate)} hint="No-shows ÷ (completed + no-shows)" />
        <Kpi label="Cancellation rate" value={pct(k.cancellationRate)} hint="Cancelled ÷ appointments in range" />
        <Kpi label="AI resolution rate" value={pct(k.aiResolutionRate)} hint="Resolved without human ÷ resolved" />
        <Kpi label="Human handover rate" value={pct(k.handoverRate)} hint="Conversations with handover ÷ new conversations" />
        <Kpi label="Automation success" value={pct(k.automationSuccessRate)} hint="Succeeded ÷ terminal executions (pending excluded)" />
        <Kpi label="Avg first response" value={k.avgFirstResponseSeconds == null ? "—" : `${Math.round(k.avgFirstResponseSeconds / 60)} min`} hint="First inbound → first valid reply" />
        <Kpi label="Qualified leads" value={k.qualifiedLeads} hint={`of ${k.totalLeads} leads in cohort`} />
      </section>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card><CardContent className="pt-4"><ChartFrame title="Lead acquisition & bookings" legend={[{ label: "Leads", color: SERIES[0]! }, { label: "Bookings", color: SERIES[2]! }]} table={{ columns: ["Day", "Leads", "Bookings"], rows: d.series.map((s) => [s.day, s.leads, s.appointments]) }}>
          <TrendChart data={d.series.map((s) => ({ label: s.day.slice(5), leads: s.leads, appointments: s.appointments }))} series={[{ key: "leads", label: "Leads", color: SERIES[0]! }, { key: "appointments", label: "Bookings", color: SERIES[2]! }]} />
        </ChartFrame></CardContent></Card>
        <Card><CardContent className="pt-4"><ChartFrame title="Lead qualification funnel" table={{ columns: ["Stage", "Leads"], rows: d.br.funnel.map((x) => [x.label, x.value]) }}><BarList data={d.br.funnel} /></ChartFrame></CardContent></Card>
        <Card><CardContent className="pt-4"><ChartFrame title="Lead sources" table={{ columns: ["Source", "Leads"], rows: d.br.bySource.map((x) => [x.label, x.value]) }}><BarList data={d.br.bySource} color={SERIES[2]} /></ChartFrame></CardContent></Card>
        <Card><CardContent className="pt-4"><ChartFrame title="Follow-up performance" description="Tasks due in range (+30 days)" table={{ columns: ["Status", "Tasks"], rows: d.br.followUps.map((x) => [x.label, x.value]) }}><BarList data={d.br.followUps} color={SERIES[0]} /></ChartFrame></CardContent></Card>
        <Card className="lg:col-span-2"><CardHeader><CardTitle>Workflow success rates</CardTitle></CardHeader><CardContent>
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs text-muted-foreground"><tr><th className="py-1 text-start">Workflow</th><th className="text-end">Succeeded</th><th className="text-end">Failed</th><th className="text-end">Skipped</th><th className="text-end">Success rate</th></tr></thead>
            <tbody>{d.automation.map((a) => <tr key={a.key} className="border-t border-border"><td className="py-1.5">{a.name}</td><td className="text-end tabular-nums">{a.succeeded}</td><td className="text-end tabular-nums text-danger">{a.failed}</td><td className="text-end tabular-nums">{a.skipped}</td><td className="text-end tabular-nums">{pct(safeDivide(a.succeeded, a.succeeded + a.failed), 0)}</td></tr>)}</tbody></table></div>
        </CardContent></Card>
        {can(ctx.role, "ai:monitor") && <Card><CardHeader><CardTitle>AI usage</CardTitle></CardHeader><CardContent className="grid grid-cols-2 gap-2 text-sm">
          <p>Requests: <b>{Number(ai.requests ?? 0)}</b></p><p>Handovers: <b>{Number(ai.handovers ?? 0)}</b></p><p>Policy refusals: <b>{Number(ai.refusals ?? 0)}</b></p><p>Errors: <b>{Number(ai.errors ?? 0)}</b></p>
          <p>Tokens: <b>{Number(ai.tokens ?? 0).toLocaleString()}</b></p><p>Estimated cost: <b>${(Number(ai.cost_micro_usd ?? 0) / 1e6).toFixed(4)}</b></p>
          <p className="col-span-2 text-xs text-muted-foreground">Costs are estimates from stored pricing assumptions; mock provider usage costs $0.</p>
        </CardContent></Card>}
        {d.integrations.length > 0 && <Card><CardHeader><CardTitle>Integration health</CardTitle></CardHeader><CardContent><ul className="grid grid-cols-2 gap-2 text-sm">{d.integrations.map((i) => <li key={i.provider} className="flex items-center justify-between gap-2"><span>{i.provider.replace("_", " ").toLowerCase()}</span><StatusBadge value={i.status} /></li>)}</ul></CardContent></Card>}
      </div>
    </div>
  );
}
