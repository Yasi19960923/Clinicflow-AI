import { Bot } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { asUiLocale, enumLabeler } from "@/lib/i18n/labels";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { env } from "@/lib/env";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { modelStatus } from "@/lib/openai/client";
import { pct, safeDivide } from "@/lib/utils";
import { getAiStats, rangeFromPreset } from "@/features/analytics/queries";
import { orgAiUsage, type OrgAiUsage } from "@/features/ai-budget/usage";
import { log, errorCode } from "@/lib/observability/logger";
import { BASE_PROMPT_VERSION } from "@/features/ai-agent/prompt";
import { INTENTS } from "@/features/ai-agent/schemas";
import { PageHeader, StatusBadge, formatDateTime, relativeTime } from "@/components/shared/page";
import { Kpi } from "@/components/shared/kpi";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AiConfigForm, Playground } from "@/components/ai/ai-client";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("aiAgent") };
}

export default async function AiAgentPage() {
  const ctx = await requirePage();
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("aiAgent");
  const label = enumLabeler(await getTranslations("enums"));
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-AE" : "en-AE");
  const range = rangeFromPreset("30d");
  const e = env();
  const access = await withUser(ctx.userId, (tx) => liveAccessFor(tx, ctx.orgId));
  const live = access.live;
  const refused = live && modelStatus(e.OPENAI_MODEL) !== "PRICED"; // fail closed: shown, never silently replaced
  const d = await withUser(ctx.userId, async (tx) => {
    const [cfg] = await tx<Array<{ ai_enabled: boolean; custom_instructions: string; default_language: "en" | "ar"; daily_request_budget: number; max_output_tokens: number; handover_on_repeated_unknown: number; enabled_intents: string[] }>>`select * from ai_configurations where organization_id = ${ctx.orgId}`;
    const monitor = can(ctx.role, "ai:monitor");
    const stats = monitor ? await getAiStats(tx, ctx.orgId, range) : {};
    const recent = monitor ? await tx<Array<{ id: string; intent: string | null; outcome: string; safety_category: string | null; provider: string; latency_ms: number | null; created_at: Date; is_playground: boolean; tool_calls: Array<{ name: string; ok: boolean }> }>>`select id, intent, outcome, safety_category, provider, latency_ms, created_at, is_playground, tool_calls from ai_interactions where organization_id = ${ctx.orgId} order by created_at desc limit 12` : [];
    const versions = monitor ? await tx<Array<{ id: string; base_prompt_version: string; note: string | null; created_at: Date }>>`select id, base_prompt_version, note, created_at from ai_prompt_versions where organization_id = ${ctx.orgId} order by created_at desc limit 5` : [];
    const evals = monitor ? await tx<Array<{ id: string; dataset_version: string; provider: string; total_cases: number; passed_cases: number; created_at: Date }>>`select id, dataset_version, provider, total_cases, passed_cases, created_at from ai_evaluation_results where organization_id = ${ctx.orgId} or organization_id is null order by created_at desc limit 5` : [];
    const [kb] = await tx<{ published: number; chunks: number }[]>`select (select count(*)::int from knowledge_documents where organization_id = ${ctx.orgId} and status = 'PUBLISHED') as published, (select count(*)::int from knowledge_chunks where organization_id = ${ctx.orgId} and is_active) as chunks`;
    return { cfg, stats, recent, versions, evals, kb, monitor };
  });
  // Owners and admins see their clinic's allowance as percentages (never platform costs or other clinics), read from
  // the spend ledger. Shown for live clinics and for any clinic that has a billing period.
  let allowance: OrgAiUsage | "unavailable" | null = null;
  if (can(ctx.role, "ai:configure")) {
    try {
      const u = await orgAiUsage(ctx.orgId);
      allowance = u.period || live ? u : null;
    } catch (err) {
      log.warn("ai.allowance_read_failed", { code: errorCode(err) });
      allowance = live ? "unavailable" : null;
    }
  }
  const s = d.stats as Record<string, number | null>;
  const n = (k: string) => Number(s[k] ?? 0);
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} />
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <Badge tone={refused ? "warning" : live ? "success" : "info"}><Bot className="size-3" />{refused ? t("providerRefused", { model: e.OPENAI_MODEL }) : live ? t("providerLive", { model: e.OPENAI_MODEL }) : t("providerMock")}</Badge>
        <Badge tone={d.cfg?.ai_enabled ? "success" : "danger"}>{d.cfg?.ai_enabled ? t("aiEnabled") : t("aiDisabled")}</Badge>
        <Badge>{t("safetyPrompt", { version: BASE_PROMPT_VERSION })}</Badge>
        <Badge tone="primary">{t("kbBadge", { docs: d.kb?.published ?? 0, chunks: d.kb?.chunks ?? 0 })}</Badge>
        <Badge>{t("intentsEnabled", { n: d.cfg?.enabled_intents.length ?? INTENTS.length })}</Badge>
      </div>
      {d.monitor && (
        <section aria-label={t("metrics")} className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <Kpi label={t("kpiRequests")} value={nf.format(n("requests"))} hint={t("kpiRequestsHint")} />
          <Kpi label={t("kpiReplied")} value={nf.format(n("replied"))} />
          <Kpi label={t("kpiHandovers")} value={nf.format(n("handovers"))} hint={pct(safeDivide(n("handovers"), n("requests")))} />
          <Kpi label={t("kpiRefusals")} value={nf.format(n("refusals"))} hint={t("kpiRefusalsHint")} />
          <Kpi label={t("kpiTokens")} value={nf.format(n("tokens"))} />
          <Kpi label={t("kpiCost")} value={<span dir="ltr">{`$${(n("cost_micro_usd") / 1_000_000).toFixed(4)}`}</span>} hint={live ? t("kpiCostLive") : t("kpiCostMock")} />
          <Kpi label={t("kpiLatency")} value={s.avg_latency_ms == null ? "—" : t("ms", { n: Math.round(Number(s.avg_latency_ms)) })} />
          <Kpi label={t("kpiFailures")} value={`${n("tool_failures")} / ${n("retrieval_misses")}`} />
        </section>
      )}
      {allowance && <AllowanceCard usage={allowance} t={t} locale={locale} nf={nf} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card id="playground"><CardHeader><CardTitle>{t("playground")}</CardTitle></CardHeader><CardContent><Playground canUse={can(ctx.role, "ai:playground")} /></CardContent></Card>
        <Card><CardHeader><CardTitle>{t("configuration")}</CardTitle></CardHeader><CardContent>
          {d.cfg && <AiConfigForm canConfigure={can(ctx.role, "ai:configure")} initial={{ aiEnabled: d.cfg.ai_enabled, customInstructions: d.cfg.custom_instructions, defaultLanguage: d.cfg.default_language, dailyRequestBudget: d.cfg.daily_request_budget, maxOutputTokens: d.cfg.max_output_tokens, handoverOnRepeatedUnknown: d.cfg.handover_on_repeated_unknown }} />}
          <div className="mt-4 rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">{t("handoverRulesTitle")}</p>
            <p>{t("handoverRules")}</p>
          </div>
        </CardContent></Card>
        {d.monitor && <Card><CardHeader><CardTitle>{t("recent")}</CardTitle></CardHeader><CardContent>
          <ul className="divide-y divide-border text-sm">{d.recent.map((r) => <li key={r.id} className="flex items-center justify-between gap-2 py-2"><span className="min-w-0"><span className="block truncate">{r.intent ? label("intent", r.intent) : "—"} {r.is_playground && <Badge>{t("playgroundBadge")}</Badge>}</span><span className="text-xs text-muted-foreground">{r.provider} · {t("ms", { n: r.latency_ms ?? 0 })} · {t("tools", { n: r.tool_calls.length })} · {relativeTime(r.created_at, locale)}</span></span><span className="flex gap-1">{r.safety_category && r.safety_category !== "NONE" && <Badge tone="danger">{label("safety", r.safety_category)}</Badge>}<StatusBadge value={r.outcome} /></span></li>)}</ul>
        </CardContent></Card>}
        {d.monitor && <Card><CardHeader><CardTitle>{t("versionsTitle")}</CardTitle></CardHeader><CardContent className="grid gap-4 text-sm">
          <div><p className="mb-1 text-xs font-medium text-muted-foreground">{t("promptVersions")}</p><ul className="space-y-1">{d.versions.map((v) => <li key={v.id} className="text-xs">{v.base_prompt_version} · <span dir="auto">{v.note ?? "—"}</span> · {formatDateTime(v.created_at, locale)}</li>)}</ul></div>
          <div><p className="mb-1 text-xs font-medium text-muted-foreground">{t("evalRuns")}</p>
            {d.evals.length === 0 ? <p className="text-xs text-muted-foreground">{t("noEvals")}</p> : <ul className="space-y-1">{d.evals.map((v) => <li key={v.id} className="flex justify-between text-xs"><span>{v.dataset_version} · {v.provider}</span><span className={v.passed_cases === v.total_cases ? "text-success" : "text-warning"}>{t("evalPassed", { passed: v.passed_cases, total: v.total_cases })} · {formatDateTime(v.created_at, locale)}</span></li>)}</ul>}
          </div>
        </CardContent></Card>}
      </div>
    </div>
  );
}

type T = Awaited<ReturnType<typeof getTranslations<"aiAgent">>>;

function AllowanceCard({ usage, t, locale, nf }: { usage: OrgAiUsage | "unavailable"; t: T; locale: "en" | "ar"; nf: Intl.NumberFormat }) {
  if (usage === "unavailable" || !usage.period) {
    return <Card className="mb-4"><CardHeader><CardTitle>{t("allowanceTitle")}</CardTitle></CardHeader><CardContent>
      <p className="text-sm text-muted-foreground">{usage === "unavailable" ? t("allowanceUnavailable") : t("allowanceNone")}</p>
    </CardContent></Card>;
  }
  const p = usage.period;
  const dateFmt = new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-AE", { dateStyle: "medium", timeZone: "Asia/Dubai" });
  if (!p.current) {
    // The last period has ended and no new one has started: nothing is available, whatever its old balance was.
    return <Card className="mb-4"><CardHeader><CardTitle>{t("allowanceTitle")}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
      <Badge tone="warning">{t("allowanceStatusEXPIRED")}</Badge>
      <p role="status" className="text-muted-foreground">{t("allowanceExpired", { end: dateFmt.format(new Date(p.end.getTime() - 1)) })}</p>
    </CardContent></Card>;
  }
  const tone = p.level >= 100 ? "bg-danger" : p.level >= 80 ? "bg-warning" : "bg-primary";
  return (
    <Card className="mb-4"><CardHeader><CardTitle>{t("allowanceTitle")}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{t("allowanceUsed", { pct: nf.format(p.usedPercent) })}</span>
        <Badge tone={p.status === "ACTIVE" ? "success" : "warning"}>{t(`allowanceStatus${p.status}`)}</Badge>
      </div>
      <div role="progressbar" aria-label={t("allowanceTitle")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.usedPercent} aria-valuetext={t("allowanceUsed", { pct: nf.format(p.usedPercent) })}
        className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${p.usedPercent}%` }} />
      </div>
      <p className="text-muted-foreground">{t("allowanceRemaining", { pct: nf.format(100 - p.usedPercent) })} · {t("allowancePeriod", { start: dateFmt.format(p.start), end: dateFmt.format(new Date(p.end.getTime() - 1)) })}</p>
      {p.level >= 80 && <p role="status" className={p.level >= 100 ? "text-danger" : "text-warning"}>{t(`allowanceLevel${p.level as 80 | 90 | 100}`)}</p>}
      {(p.requests.inFlight > 0 || p.requests.uncertain > 0) && <p className="text-xs text-muted-foreground">
        {p.requests.inFlight > 0 && t("allowanceInFlight", { n: nf.format(p.requests.inFlight) })}{p.requests.inFlight > 0 && p.requests.uncertain > 0 && " · "}
        {p.requests.uncertain > 0 && t("allowanceUncertain", { n: nf.format(p.requests.uncertain) })}
      </p>}
      <p className="text-xs text-muted-foreground">{t("allowanceNote")}</p>
    </CardContent></Card>
  );
}
