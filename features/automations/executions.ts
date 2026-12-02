import { withService, type Tx } from "@/lib/db";
import { redact } from "@/lib/observability/logger";

export type ExecutionRecord = {
  orgId: string;
  workflowKey: string;
  executor: "BUILT_IN" | "N8N" | "DEMO_MANUAL";
  status: "SUCCEEDED" | "FAILED" | "SKIPPED" | "CANCELLED";
  correlationId?: string | null;
  jobId?: string | null;
  attempt?: number;
  startedAt: Date;
  steps: Array<{ step: string; status: string; detail?: string }>;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  errorCode?: string | null;
  errorMessage?: string | null;
};

/** Persist a real execution record (inputs/outputs redacted). */
export async function recordExecution(rec: ExecutionRecord, tx?: Tx): Promise<void> {
  const run = async (t: Tx) => {
    const [wf] = await t<{ id: string }[]>`select id from automation_workflows where organization_id = ${rec.orgId} and key = ${rec.workflowKey}`;
    if (!wf) return;
    const finished = new Date();
    await t`insert into automation_executions (organization_id, workflow_id, job_id, executor, status, attempt, correlation_id, input_summary, output_summary, steps, error_code, error_message, started_at, finished_at, duration_ms)
      values (${rec.orgId}, ${wf.id}, ${rec.jobId ?? null}, ${rec.executor}, ${rec.status}, ${rec.attempt ?? 1}, ${rec.correlationId ?? null}::uuid,
        ${t.json(redact(rec.input ?? {}) as never)}, ${t.json(redact(rec.output ?? {}) as never)}, ${t.json(rec.steps as never)},
        ${rec.errorCode ?? null}, ${rec.errorMessage?.slice(0, 500) ?? null}, ${rec.startedAt}, ${finished}, ${finished.getTime() - rec.startedAt.getTime()})`;
  };
  if (tx) await run(tx);
  else await withService(run);
}
