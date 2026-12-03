import { Download } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { pct, safeDivide } from "@/lib/utils";
import { asUiLocale, enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { getAiStats, getAutomationStats, getBreakdowns, getKpis, getSeries, rangeFromPreset } from "@/features/analytics/queries";
import { PageHeader, StatusBadge, formatDateTime } from "@/components/shared/page";
import { FilterBar } from "@/components/shared/filters";
import { Kpi } from "@/components/shared/kpi";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/shared/print-button";
import { BarList, ChartFrame, SERIES, TrendChart } from "@/components/charts/charts";

export async function generateMetadata() {
  return { title: (await getTranslations("analytics"))("metaTitle") };
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePage("analytics:view");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("analytics");
  const tw = await getTranslations("workflows");
  const label = enumLabeler(await getTranslations("enums"));
  const status = statusLabeler(await getTranslations("status"));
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
  const funnel = d.br.funnel.map((x) => ({ label: status(x.label), value: x.value }));
  const sources = d.br.bySource.map((x) => ({ label: label("source", x.label), value: x.value }));
  const followUps = d.br.followUps.map((x) => ({ label: status(x.label), value: x.value }));
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-AE" : "en-AE");
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description", { from: formatDateTime(r.from, locale, { dateStyle: "medium" }), to: formatDateTime(r.to, locale, { dateStyle: "medium" }) })} synthetic={d.synthetic}
        actions={<>{can(ctx.role, "analytics:export") && <Button variant="outline" asChild><a href={`/api/analytics?${exportQs}`} download><Download />{t("exportCsv")}</a></Button>}<PrintButton /></>} />
      <FilterBar branches={d.branches.map((b) => ({ value: b.id, label: b.name }))} />
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label={t("rates")}>
        <Kpi label={t("conversion")} value={pct(k.leadToBookingConversion)} hint={t("conversionHint")} />
        <Kpi label={t("noShow")} value={pct(k.noShowRate)} hint={t("noShowHint")} />
        <Kpi label={t("cancellation")} value={pct(k.cancellationRate)} hint={t("cancellationHint")} />
        <Kpi label={t("aiResolution")} value={pct(k.aiResolutionRate)} hint={t("aiResolutionHint")} />
        <Kpi label={t("handoverRate")} value={pct(k.handoverRate)} hint={t("handoverRateHint")} />
        <Kpi label={t("automationSuccess")} value={pct(k.automationSuccessRate)} hint={t("automationSuccessHint")} />
        <Kpi label={t("firstResponse")} value={k.avgFirstResponseSeconds == null ? "—" : t("minutes", { n: Math.round(k.avgFirstResponseSeconds / 60) })} hint={t("firstResponseHint")} />
        <Kpi label={t("qualified")} value={k.qualifiedLeads} hint={t("qualifiedHint", { total: k.totalLeads })} />
      </section>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card><CardContent className="pt-4"><ChartFrame title={t("chartAcquisition")} legend={[{ label: t("leads"), color: SERIES[0]! }, { label: t("bookings"), color: SERIES[2]! }]} table={{ columns: [t("day"), t("leads"), t("bookings")], rows: d.series.map((s) => [s.day, s.leads, s.appointments]) }}>
          <TrendChart data={d.series.map((s) => ({ label: s.day.slice(5), leads: s.leads, appointments: s.appointments }))} series={[{ key: "leads", label: t("leads"), color: SERIES[0]! }, { key: "appointments", label: t("bookings"), color: SERIES[2]! }]} />
        </ChartFrame></CardContent></Card>
        <Card><CardContent className="pt-4"><ChartFrame title={t("chartFunnel")} table={{ columns: [t("stage"), t("leads")], rows: funnel.map((x) => [x.label, x.value]) }}><BarList data={funnel} /></ChartFrame></CardContent></Card>
        <Card><CardContent className="pt-4"><ChartFrame title={t("chartSources")} table={{ columns: [t("source"), t("leads")], rows: sources.map((x) => [x.label, x.value]) }}><BarList data={sources} color={SERIES[2]} /></ChartFrame></CardContent></Card>
        <Card><CardContent className="pt-4"><ChartFrame title={t("chartFollowUps")} description={t("chartFollowUpsDescription")} table={{ columns: [t("status"), t("tasks")], rows: followUps.map((x) => [x.label, x.value]) }}><BarList data={followUps} color={SERIES[0]} /></ChartFrame></CardContent></Card>
        <Card className="lg:col-span-2"><CardHeader><CardTitle>{t("workflowRates")}</CardTitle></CardHeader><CardContent>
          <div className="relative overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs text-muted-foreground"><tr><th scope="col" className="py-1 text-start">{t("workflow")}</th><th scope="col" className="text-end">{t("succeeded")}</th><th scope="col" className="text-end">{t("failed")}</th><th scope="col" className="text-end">{t("skipped")}</th><th scope="col" className="text-end">{t("successRate")}</th></tr></thead>
            <tbody>{d.automation.map((a) => <tr key={a.key} className="border-t border-border"><td className="py-1.5">{tw.has(`${a.key}.name`) ? tw(`${a.key}.name`) : a.name}</td><td className="text-end tabular-nums">{a.succeeded}</td><td className="text-end tabular-nums text-danger">{a.failed}</td><td className="text-end tabular-nums">{a.skipped}</td><td className="text-end tabular-nums">{pct(safeDivide(a.succeeded, a.succeeded + a.failed), 0)}</td></tr>)}</tbody></table></div>
        </CardContent></Card>
        {can(ctx.role, "ai:monitor") && <Card><CardHeader><CardTitle>{t("aiUsage")}</CardTitle></CardHeader><CardContent className="grid grid-cols-2 gap-2 text-sm">
          <p>{t("requests")} <b>{nf.format(Number(ai.requests ?? 0))}</b></p><p>{t("handovers")} <b>{nf.format(Number(ai.handovers ?? 0))}</b></p><p>{t("refusals")} <b>{nf.format(Number(ai.refusals ?? 0))}</b></p><p>{t("errors")} <b>{nf.format(Number(ai.errors ?? 0))}</b></p>
          <p>{t("tokens")} <b>{nf.format(Number(ai.tokens ?? 0))}</b></p><p>{t("estimatedCost")} <b dir="ltr">${(Number(ai.cost_micro_usd ?? 0) / 1e6).toFixed(4)}</b></p>
          <p className="col-span-2 text-xs text-muted-foreground">{t("costNote")}</p>
        </CardContent></Card>}
        {d.integrations.length > 0 && <Card><CardHeader><CardTitle>{t("integrationHealth")}</CardTitle></CardHeader><CardContent><ul className="grid grid-cols-2 gap-2 text-sm">{d.integrations.map((i) => <li key={i.provider} className="flex items-center justify-between gap-2"><span>{label("provider", i.provider)}</span><StatusBadge value={i.status} /></li>)}</ul></CardContent></Card>}
      </div>
    </div>
  );
}
