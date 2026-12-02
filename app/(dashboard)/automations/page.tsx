import Link from "next/link";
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

export const metadata = { title: "Automations" };

type Wf = { id: string; key: string; name: string; description: string; trigger_description: string; schedule_description: string | null; executor: string; is_enabled: boolean; n8n_workflow_file: string | null; executions: number; succeeded: number; failed: number; last_run: Date | null; avg_ms: number | null; next_run: Date | null };

export default async function AutomationsPage({ searchParams }: { searchParams: Promise<{ wf?: string; exec?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage("automations:view");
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
      <PageHeader title="Automation center" description="Twelve workflows with real execution history. Each workflow has exactly one authoritative executor (built-in or n8n) so messages are never sent twice." actions={can(ctx.role, "automations:retry") ? <RunDueJobsButton /> : undefined} />
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <Badge tone={n8n ? "success" : "neutral"}>n8n: {n8n ? "base URL configured (connectivity not verified)" : "not connected — built-in executor active"}</Badge>
        <Badge tone="info">{d.pending?.due ?? 0} jobs due · {d.pending?.scheduled ?? 0} scheduled</Badge>
        <Badge>Executions labeled BUILT_IN are run by ClinicFlow&apos;s demo/default executor</Badge>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Card><Table>
          <THead><tr><TH>Workflow</TH><TH>Runs</TH><TH>Success</TH><TH className="hidden md:table-cell">Last run</TH><TH className="hidden lg:table-cell">Next</TH><TH>Executor / on</TH></tr></THead>
          <TBody>{d.wfs.map((w) => (
            <TR key={w.id} className={w.id === sel?.id ? "bg-accent-soft/40" : undefined}>
              <TD><Link href={`?wf=${w.id}`} className="font-medium hover:text-primary">{w.name}</Link><div className="text-xs text-muted-foreground">{w.trigger_description}</div></TD>
              <TD className="tabular-nums">{w.executions}{w.failed > 0 && <span className="block text-xs text-danger">{w.failed} failed</span>}</TD>
              <TD className="tabular-nums">{pct(safeDivide(w.succeeded, w.succeeded + w.failed), 0)}</TD>
              <TD className="hidden text-xs md:table-cell">{relativeTime(w.last_run)}</TD>
              <TD className="hidden text-xs lg:table-cell">{w.next_run ? formatDateTime(w.next_run) : w.schedule_description ?? "on event"}</TD>
              <TD><WorkflowControls id={w.id} enabled={w.is_enabled} executor={w.executor} canConfigure={can(ctx.role, "automations:configure")} /></TD>
            </TR>
          ))}</TBody>
        </Table></Card>
        <div className="grid content-start gap-4">
          {sel && <Card><CardHeader><CardTitle>{sel.name}</CardTitle><p className="text-xs text-muted-foreground">{sel.description}</p></CardHeader><CardContent className="grid gap-2 text-xs">
            <p><span className="text-muted-foreground">Trigger:</span> {sel.trigger_description}</p>
            <p><span className="text-muted-foreground">Importable n8n JSON:</span> <code>{sel.n8n_workflow_file}</code></p>
            <p><span className="text-muted-foreground">Average duration:</span> {sel.avg_ms ? `${Math.round(sel.avg_ms)} ms` : "—"}</p>
            <p className="font-medium">Execution history</p>
            {d.executions.length === 0 ? <EmptyState title="No executions yet" /> : (
              <ul className="divide-y divide-border">{d.executions.map((e) => (
                <li key={e.id} className="py-2">
                  <Link href={`?wf=${sel.id}&exec=${e.id}`} className="flex items-center justify-between gap-2 hover:text-primary"><span>{formatDateTime(e.started_at)} · {e.executor.toLowerCase().replace("_", "-")} · attempt {e.attempt} · {e.duration_ms ?? "—"}ms</span><StatusBadge value={e.status} /></Link>
                  {execId === e.id && (
                    <div className="mt-2 rounded-md bg-muted/60 p-2">
                      <p className="text-muted-foreground">Correlation ID: <code>{e.correlation_id ?? "—"}</code></p>
                      <ol className="mt-1 space-y-0.5">{e.steps.map((s, i) => <li key={i} className="flex justify-between gap-2"><span>{i + 1}. {s.step.replaceAll("_", " ")}{s.detail ? ` — ${s.detail}` : ""}</span><span className={s.status === "failed" || s.status === "error" ? "text-danger" : "text-muted-foreground"}>{s.status}</span></li>)}</ol>
                      {e.error_code && <p className="mt-1 text-danger">{e.error_code}: {e.error_message}</p>}
                      <p className="mt-1 text-muted-foreground">Input (redacted): <code>{JSON.stringify(e.input_summary)}</code></p>
                      <p className="text-muted-foreground">Output (redacted): <code>{JSON.stringify(e.output_summary)}</code></p>
                    </div>
                  )}
                </li>
              ))}</ul>
            )}
          </CardContent></Card>}
          {can(ctx.role, "automations:retry") && <Card><CardHeader><CardTitle>Failed, dead-letter & in-flight jobs</CardTitle><p className="text-xs text-muted-foreground">Failed jobs retry automatically with exponential backoff + jitter; dead-letter jobs need a manual retry.</p></CardHeader><CardContent>
            {d.jobs.length === 0 ? <EmptyState title="No failed jobs" /> : <ul className="divide-y divide-border text-sm">{d.jobs.map((j) => (
              <li key={j.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0"><span className="block font-medium">{j.job_type.replaceAll("_", " ")}</span><span className="block truncate text-xs text-muted-foreground">{j.last_error_code ?? "—"} · attempt {j.attempts}/{j.max_attempts} · {j.status === "FAILED" ? `next try ${formatDateTime(j.run_at)}` : relativeTime(j.updated_at)}</span></span>
                <span className="flex items-center gap-2"><StatusBadge value={j.status} />{j.status !== "PROCESSING" && <RetryButton jobId={j.id} />}</span>
              </li>
            ))}</ul>}
          </CardContent></Card>}
        </div>
      </div>
    </div>
  );
}
