import { Bot } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { env } from "@/lib/env";
import { pct, safeDivide } from "@/lib/utils";
import { getAiStats, rangeFromPreset } from "@/features/analytics/queries";
import { BASE_PROMPT_VERSION } from "@/features/ai-agent/prompt";
import { INTENTS } from "@/features/ai-agent/schemas";
import { PageHeader, StatusBadge, formatDateTime, relativeTime } from "@/components/shared/page";
import { Kpi } from "@/components/shared/kpi";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AiConfigForm, Playground } from "@/components/ai/ai-client";

export const metadata = { title: "AI agent" };

export default async function AiAgentPage() {
  const ctx = await requirePage();
  const range = rangeFromPreset("30d");
  const e = env();
  const live = Boolean(e.OPENAI_API_KEY);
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
  const s = d.stats as Record<string, number | null>;
  const n = (k: string) => Number(s[k] ?? 0);
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="AI agent — Flow Assistant" description="Administrative assistant only. Medical, urgent and injection safety is enforced by deterministic rules before the model." />
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <Badge tone={live ? "success" : "info"}><Bot className="size-3" />Provider: {live ? `OpenAI (${e.OPENAI_MODEL}) — implemented, not live-tested here` : "Mock provider (deterministic, demo mode)"}</Badge>
        <Badge tone={d.cfg?.ai_enabled ? "success" : "danger"}>AI {d.cfg?.ai_enabled ? "enabled" : "disabled"}</Badge>
        <Badge>Safety prompt {BASE_PROMPT_VERSION}</Badge>
        <Badge tone="primary">Knowledge base: {d.kb?.published ?? 0} published docs · {d.kb?.chunks ?? 0} chunks</Badge>
        <Badge>{d.cfg?.enabled_intents.length ?? INTENTS.length} intents enabled</Badge>
      </div>
      {d.monitor && (
        <section aria-label="AI metrics (last 30 days)" className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <Kpi label="AI requests" value={n("requests")} hint="Excl. playground, 30d" />
          <Kpi label="Replied" value={n("replied")} />
          <Kpi label="Handovers" value={n("handovers")} hint={pct(safeDivide(n("handovers"), n("requests")))} />
          <Kpi label="Refusals" value={n("refusals")} hint="Policy-blocked" />
          <Kpi label="Tokens" value={n("tokens").toLocaleString()} />
          <Kpi label="Est. cost" value={`$${(n("cost_micro_usd") / 1_000_000).toFixed(4)}`} hint={live ? "Estimated from stored pricing assumptions" : "Mock: $0"} />
          <Kpi label="Avg latency" value={s.avg_latency_ms == null ? "—" : `${Math.round(Number(s.avg_latency_ms))}ms`} />
          <Kpi label="Tool / retrieval failures" value={`${n("tool_failures")} / ${n("retrieval_misses")}`} />
        </section>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card id="playground"><CardHeader><CardTitle>Test conversation playground</CardTitle></CardHeader><CardContent><Playground canUse={can(ctx.role, "ai:playground")} /></CardContent></Card>
        <Card><CardHeader><CardTitle>Configuration</CardTitle></CardHeader><CardContent>
          {d.cfg && <AiConfigForm canConfigure={can(ctx.role, "ai:configure")} initial={{ aiEnabled: d.cfg.ai_enabled, customInstructions: d.cfg.custom_instructions, defaultLanguage: d.cfg.default_language, dailyRequestBudget: d.cfg.daily_request_budget, maxOutputTokens: d.cfg.max_output_tokens, handoverOnRepeatedUnknown: d.cfg.handover_on_repeated_unknown }} />}
          <div className="mt-4 rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Human handover rules (fixed)</p>
            <p>Clinical questions, side effects, suitability, medications → clinician queue. Apparent emergencies → fixed emergency guidance (998) + urgent handover. Complaints and explicit requests → staff. Prompt-injection and cross-customer data requests → refused.</p>
          </div>
        </CardContent></Card>
        {d.monitor && <Card><CardHeader><CardTitle>Recent AI interactions</CardTitle></CardHeader><CardContent>
          <ul className="divide-y divide-border text-sm">{d.recent.map((r) => <li key={r.id} className="flex items-center justify-between gap-2 py-2"><span className="min-w-0"><span className="block truncate">{r.intent ?? "—"} {r.is_playground && <Badge>playground</Badge>}</span><span className="text-xs text-muted-foreground">{r.provider} · {r.latency_ms ?? "—"}ms · {r.tool_calls.length} tools · {relativeTime(r.created_at)}</span></span><span className="flex gap-1">{r.safety_category && r.safety_category !== "NONE" && <Badge tone="danger">{r.safety_category.toLowerCase()}</Badge>}<StatusBadge value={r.outcome === "REPLIED" ? "SUCCEEDED" : r.outcome === "HANDOVER" ? "PENDING" : "FAILED"} /></span></li>)}</ul>
        </CardContent></Card>}
        {d.monitor && <Card><CardHeader><CardTitle>Prompt versions & evaluations</CardTitle></CardHeader><CardContent className="grid gap-4 text-sm">
          <div><p className="mb-1 text-xs font-medium text-muted-foreground">Prompt versions</p><ul className="space-y-1">{d.versions.map((v) => <li key={v.id} className="text-xs">{v.base_prompt_version} · {v.note ?? "—"} · {formatDateTime(v.created_at)}</li>)}</ul></div>
          <div><p className="mb-1 text-xs font-medium text-muted-foreground">Evaluation runs (pnpm test:evals)</p>
            {d.evals.length === 0 ? <p className="text-xs text-muted-foreground">No evaluation runs recorded yet.</p> : <ul className="space-y-1">{d.evals.map((v) => <li key={v.id} className="flex justify-between text-xs"><span>{v.dataset_version} · {v.provider}</span><span className={v.passed_cases === v.total_cases ? "text-success" : "text-warning"}>{v.passed_cases}/{v.total_cases} passed · {formatDateTime(v.created_at)}</span></li>)}</ul>}
          </div>
        </CardContent></Card>}
      </div>
    </div>
  );
}
