import { randomUUID } from "node:crypto";
import { withService } from "@/lib/db";
import { log, errorCode } from "@/lib/observability/logger";
import { isRetryable } from "@/lib/queue/backoff";
import { ProviderError } from "@/integrations/types";
import { claimJobs, completeJob, failJob, type JobRow } from "@/features/automations/jobs";
import { enqueueJob } from "@/features/automations/outbox";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { enqueueStaleReindex } from "@/features/knowledge-base/rebuild";
import { recordExecution } from "@/features/automations/executions";
import { getHandler, HandlerError, type Step } from "@/features/automations/handlers";

export type WorkerSummary = { claimed: number; succeeded: number; skipped: number; failed: number; deadLettered: number };
type Outcome = "succeeded" | "skipped" | "failed" | "deadLettered";

/**
 * Execute one already-claimed job with the built-in handler and record the
 * execution. Shared by the built-in worker and the n8n executor endpoint, so
 * messaging policy and idempotency are enforced in one place.
 */
export async function executeClaimedJob(job: JobRow, workerId: string, executor: "BUILT_IN" | "N8N"): Promise<Outcome> {
  const started = new Date();
  const steps: Step[] = [];
  const handler = getHandler(job.job_type);
  try {
    if (!handler) throw new HandlerError("UNKNOWN_JOB_TYPE", false);
    const result = await handler(job, steps);
    await withService((tx) => completeJob(tx, job.id, workerId));
    if (job.workflow_key) await recordExecution({ orgId: job.organization_id, workflowKey: job.workflow_key, executor, status: result.status ?? "SUCCEEDED", correlationId: job.correlation_id, jobId: job.id, attempt: job.attempts, startedAt: started, steps, input: { jobType: job.job_type }, output: result.output });
    return result.status === "SKIPPED" ? "skipped" : "succeeded";
  } catch (err) {
    const code = err instanceof HandlerError || err instanceof ProviderError ? err.code : errorCode(err);
    const retryable = err instanceof HandlerError || err instanceof ProviderError ? err.retryable && isRetryable(code) : true;
    const message = err instanceof Error ? err.message : "Unknown error";
    const state = await withService((tx) => failJob(tx, job, workerId, code, message, retryable));
    steps.push({ step: "error", status: "failed", detail: code });
    log.warn("worker.job_failed", { jobId: job.id, jobType: job.job_type, code, attempt: job.attempts, state });
    if (job.workflow_key) await recordExecution({ orgId: job.organization_id, workflowKey: job.workflow_key, executor, status: "FAILED", correlationId: job.correlation_id, jobId: job.id, attempt: job.attempts, startedAt: started, steps, input: { jobType: job.job_type }, errorCode: code, errorMessage: `${message}${state === "DEAD_LETTER" ? " — moved to dead-letter" : " — retry scheduled with backoff"}` });
    return state === "DEAD_LETTER" ? "deadLettered" : "failed";
  }
}

/**
 * Built-in executor: claims due BUILT_IN jobs and runs them. Triggered by the
 * scheduler endpoint (cron / n8n schedule), `pnpm worker:run`, or the
 * authorized "Run due jobs" demo button (org-scoped).
 */
export async function runDueJobs(opts: { orgId?: string; limit?: number; workerId?: string } = {}): Promise<WorkerSummary> {
  const workerId = opts.workerId ?? `builtin-${randomUUID().slice(0, 8)}`;
  const jobs = await claimJobs({ executor: "BUILT_IN", workerId, limit: opts.limit ?? 25, orgId: opts.orgId });
  const summary: WorkerSummary = { claimed: jobs.length, succeeded: 0, skipped: 0, failed: 0, deadLettered: 0 };
  for (const job of jobs) {
    const outcome = await executeClaimedJob(job, workerId, "BUILT_IN");
    summary[outcome]++;
  }
  return summary;
}

/** Enqueue scheduled workflow scans (idempotent per time bucket), then run due jobs. */
export async function runScheduler(opts: { orgId?: string; now?: Date } = {}): Promise<WorkerSummary & { scheduled: number }> {
  const now = opts.now ?? new Date();
  const bucket15 = Math.floor(now.getTime() / (15 * 60_000));
  const bucket10 = Math.floor(now.getTime() / (10 * 60_000));
  const day = new Date(now.getTime() + 4 * 3_600_000).toISOString().slice(0, 10);
  let scheduled = 0;
  await withService(async (tx) => {
    const orgs = await tx<{ id: string }[]>`select id from organizations where archived_at is null and (${opts.orgId ?? null}::uuid is null or id = ${opts.orgId ?? null}::uuid)`;
    for (const o of orgs) {
      for (const [jobType, wf, key] of [
        ["follow_up_scan", "wf06_lead_follow_up", `follow_up_scan:${bucket15}`],
        ["failure_recovery_scan", "wf10_integration_failure_recovery", `failure_recovery_scan:${bucket10}`],
        ["daily_summary", "wf09_daily_operations_summary", `daily_summary:${day}`],
        ["retention_purge", "system_retention", `retention_purge:${day}`],
      ] as const) {
        if (await enqueueJob(tx, { orgId: o.id, jobType, workflowKey: wf, payload: {}, dedupKey: key })) scheduled++;
      }
      // Re-index documents whose chunks are not in the organization's current embedding space (provider switched).
      scheduled += await enqueueStaleReindex(tx, o.id, getEmbeddingProvider(await liveAccessFor(tx, o.id)).space);
    }
  });
  const summary = await runDueJobs({ orgId: opts.orgId, limit: 100 });
  return { ...summary, scheduled };
}
