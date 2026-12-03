import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { asUiLocale, enumLabeler } from "@/lib/i18n/labels";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { env } from "@/lib/env";
import { pct, safeDivide } from "@/lib/utils";
import { PageHeader, StatusBadge, formatDateTime, relativeTime, EmptyState } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { RetryButton, RunDueJobsButton, WorkflowControls } from "@/components/ai/automation-client";
import { n8nRole } from "@/features/automations/executor-policy";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("automations") };
}

type Wf = { id: string; key: string; name: string; description: string; trigger_description: string; schedule_description: string | null; executor: string; is_enabled: boolean; n8n_workflow_file: string | null; executions: number; succeeded: number; failed: number; last_run: Date | null; avg_ms: number | null; next_run: Date | null };

export default async function AutomationsPage({ searchParams }: { searchParams: Promise<{ wf?: string; exec?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage("automations:view");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("automations");
  const tw = await getTranslations("workflows");
  const label = enumLabeler(await getTranslations("enums"));
  const wfText = (w: { key: string; name: string; description: string; trigger_description: string }, field: "name" | "description" | "trigger") =>
    tw.has(`${w.key}.${field}`) ? tw(`${w.key}.${field}`) : field === "name" ? w.name : field === "description" ? w.description : w.trigger_description;
  const n8n = Boolean(env().N8N_BASE_URL);
  const d = await withUser(ctx.userId, async (tx) => {
    const wfs = await tx<Wf[]>`
      select w.*, (select count(*)::int from automation_executions e where e.workflow_id = w.id) as executions,
        (select count(*)::int from automation_executions e where e.workflow_id = w.id and e.status = 'SUCCEEDED') as succeeded,
        (select count(*)::int from automation_executions e where e.workflow_id = w.id and e.status = 'FAILED') as failed,
        (select max(started_at) from automation_executions e where e.workflow_id = w.id) as last_run,
        (select avg(duration_ms)::float from automation_executions e where e.workflow_id = w.id) as avg_ms,
        (select min(run_at) from jobs j where j.organization_id = w.organization_id and j.workflow_key = w.key and j.status = 'PENDING') as next_run
      from automation_workflows w where w.organization_id = ${ctx.orgId} order by w.key`;
    const selected = wfs.find((w) => w.id === sp.wf) ?? wfs[0];
    const executions = selected ? await tx<Array<{ id: string; status: string; executor: string; attempt: number; started_at: Date; duration_ms: number | null; error_code: string | null; error_message: string | null; correlation_id: string | null; steps: Array<{ step: string; status: string; detail?: string }>; input_summary: Record<string, unknown>; output_summary: Record<string, unknown> }>>`
      select id, status, executor, attempt, started_at, duration_ms, error_code, error_message, correlation_id, steps, input_summary, output_summary from automation_executions where workflow_id = ${selected.id} order by started_at desc limit 25` : [];
    const jobs = can(ctx.role, "automations:retry") ? await tx<Array<{ id: string; job_type: string; status: string; attempts: number; max_attempts: number; run_at: Date; last_error_code: string | null; last_error_message: string | null; executor: string; updated_at: Date }>>`
      select id, job_type, status, attempts, max_attempts, run_at, last_error_code, last_error_message, executor, updated_at from jobs where organization_id = ${ctx.orgId} and status in ('FAILED','DEAD_LETTER','PROCESSING') order by updated_at desc limit 20` : [];
    const [pending] = await tx<{ due: number; scheduled: number }[]>`select count(*) filter (where run_at <= now())::int as due, count(*) filter (where run_at > now())::int as scheduled from jobs where organization_id = ${ctx.orgId} and status = 'PENDING'`;
    return { wfs, selected, executions, jobs, pending };
  });
  const sel = d.selected;
  const execId = sp.exec;
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} actions={can(ctx.role, "automations:retry") ? <RunDueJobsButton /> : undefined} />
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <Badge tone={n8n ? "success" : "neutral"}>{n8n ? t("n8nConfigured") : t("n8nNotConnected")}</Badge>
        <Badge tone="info">{t("jobsDue", { due: d.pending?.due ?? 0, scheduled: d.pending?.scheduled ?? 0 })}</Badge>
        <Badge>{t("builtInNote")}</Badge>
      </div>
      <p className="mb-4 max-w-4xl text-xs text-muted-foreground">{t("executorLegend")}</p>
      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Card><Table>
          <THead><tr><TH>{t("workflow")}</TH><TH>{t("runs")}</TH><TH>{t("success")}</TH><TH className="hidden md:table-cell">{t("lastRun")}</TH><TH className="hidden lg:table-cell">{t("nextRun")}</TH><TH>{t("executorOn")}</TH></tr></THead>
          <TBody>{d.wfs.map((w) => (
            <TR key={w.id} className={w.id === sel?.id ? "bg-accent-soft/40" : undefined}>
              <TD><Link href={`?wf=${w.id}`} aria-current={w.id === sel?.id ? "true" : undefined} className="font-medium hover:text-primary">{wfText(w, "name")}</Link><div className="text-xs text-muted-foreground">{wfText(w, "trigger")}</div></TD>
              <TD className="tabular-nums">{w.executions}{w.failed > 0 && <span className="block text-xs text-danger">{t("failedCount", { n: w.failed })}</span>}</TD>
              <TD className="tabular-nums">{pct(safeDivide(w.succeeded, w.succeeded + w.failed), 0)}</TD>
              <TD className="hidden text-xs md:table-cell">{relativeTime(w.last_run, locale)}</TD>
              <TD className="hidden text-xs lg:table-cell">{w.next_run ? formatDateTime(w.next_run, locale) : w.schedule_description ? <span dir="ltr">{w.schedule_description}</span> : t("onEvent")}</TD>
              <TD><WorkflowControls id={w.id} enabled={w.is_enabled} executor={w.executor} canConfigure={can(ctx.role, "automations:configure")} n8nRole={n8nRole(w.key)} /></TD>
            </TR>
          ))}</TBody>
        </Table></Card>
        <div className="grid content-start gap-4">
          {sel && <Card><CardHeader><CardTitle>{wfText(sel, "name")}</CardTitle><p className="text-xs text-muted-foreground">{wfText(sel, "description")}</p></CardHeader><CardContent className="grid gap-2 text-xs">
            <p><span className="text-muted-foreground">{t("trigger")}</span> {wfText(sel, "trigger")}</p>
            <p><span className="text-muted-foreground">{t("n8nJson")}</span> <code dir="ltr">{sel.n8n_workflow_file}</code></p>
            <p><span className="text-muted-foreground">{t("avgDuration")}</span> {sel.avg_ms ? t("ms", { n: Math.round(sel.avg_ms) }) : "—"}</p>
            <p className="font-medium">{t("history")}</p>
            {d.executions.length === 0 ? <EmptyState title={t("noExecutions")} /> : (
              <ul className="divide-y divide-border">{d.executions.map((e) => (
                <li key={e.id} className="py-2">
                  <Link href={`?wf=${sel.id}&exec=${e.id}`} className="flex items-center justify-between gap-2 hover:text-primary"><span>{formatDateTime(e.started_at, locale)} · {label("executor", e.executor)} · {t("attempt", { n: e.attempt })} · {e.duration_ms == null ? "—" : t("ms", { n: e.duration_ms })}</span><StatusBadge value={e.status} /></Link>
                  {execId === e.id && (
                    <div className="mt-2 rounded-md bg-muted/60 p-2">
                      <p className="text-muted-foreground">{t("correlationId")} <code dir="ltr">{e.correlation_id ?? "—"}</code></p>
                      <ol className="mt-1 space-y-0.5" dir="ltr">{e.steps.map((s, i) => <li key={i} className="flex justify-between gap-2"><span>{i + 1}. {s.step.replaceAll("_", " ")}{s.detail ? ` — ${s.detail}` : ""}</span><span className={s.status === "failed" || s.status === "error" ? "text-danger" : "text-muted-foreground"}>{s.status}</span></li>)}</ol>
                      {e.error_code && <p className="mt-1 text-danger" dir="ltr">{e.error_code}: {e.error_message}</p>}
                      <p className="mt-1 text-muted-foreground">{t("inputRedacted")} <code dir="ltr">{JSON.stringify(e.input_summary)}</code></p>
                      <p className="text-muted-foreground">{t("outputRedacted")} <code dir="ltr">{JSON.stringify(e.output_summary)}</code></p>
                    </div>
                  )}
                </li>
              ))}</ul>
            )}
          </CardContent></Card>}
          {can(ctx.role, "automations:retry") && <Card><CardHeader><CardTitle>{t("jobsTitle")}</CardTitle><p className="text-xs text-muted-foreground">{t("jobsDescription")}</p></CardHeader><CardContent>
            {d.jobs.length === 0 ? <EmptyState title={t("noFailedJobs")} /> : <ul className="divide-y divide-border text-sm">{d.jobs.map((j) => (
              <li key={j.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0"><span className="block font-medium">{label("jobType", j.job_type)}</span><span className="block truncate text-xs text-muted-foreground"><span dir="ltr">{j.last_error_code ?? "—"}</span> · {t("attemptOf", { n: j.attempts, max: j.max_attempts })} · {j.status === "FAILED" ? t("nextTry", { date: formatDateTime(j.run_at, locale) }) : relativeTime(j.updated_at, locale)}</span></span>
                <span className="flex items-center gap-2"><StatusBadge value={j.status} />{j.status !== "PROCESSING" && <RetryButton jobId={j.id} />}</span>
              </li>
            ))}</ul>}
          </CardContent></Card>}
        </div>
      </div>
    </div>
  );
}
