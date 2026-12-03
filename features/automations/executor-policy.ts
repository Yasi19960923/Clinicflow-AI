import { AppError } from "@/lib/api/errors";

/**
 * What a workflow's n8n counterpart does. Pure: no I/O.
 *
 * - `JOB_EXECUTOR`: the n8n workflow claims the workflow's jobs through `/api/internal/jobs/claim` and runs them through
 *   `/api/internal/jobs/execute`, so n8n can be the workflow's authoritative executor.
 * - `SCHEDULER_TRIGGER`: the n8n workflow only POSTs `/api/internal/scheduler` (a clock). It never claims jobs.
 * - `INBOUND_WEBHOOK`: the n8n workflow only forwards verified inbound messages to `/api/internal/messages`
 *   (ingestion orchestration); ClinicFlow processes them on its built-in pipeline. It never claims jobs.
 *
 * Only `JOB_EXECUTOR` workflows may use the `N8N` executor: an `N8N` job of any other workflow is never claimed and
 * stays PENDING. Keep in sync with `scripts/n8n-schedule.mjs`, the generated `n8n/workflows/*.json` and the database
 * trigger `app.enforce_workflow_executor()` (all checked in tests/unit/executor-policy.test.ts and
 * tests/integration/automation-executor-policy.test.ts).
 */
export type N8nRole = "JOB_EXECUTOR" | "SCHEDULER_TRIGGER" | "INBOUND_WEBHOOK";
export type Executor = "BUILT_IN" | "N8N";

const BUILT_IN_ONLY: Readonly<Record<string, Exclude<N8nRole, "JOB_EXECUTOR">>> = {
  wf01_incoming_whatsapp: "INBOUND_WEBHOOK",
  wf04_appointment_reminder: "SCHEDULER_TRIGGER",
  wf06_lead_follow_up: "SCHEDULER_TRIGGER",
  wf09_daily_operations_summary: "SCHEDULER_TRIGGER",
  wf10_integration_failure_recovery: "SCHEDULER_TRIGGER",
  system_retention: "SCHEDULER_TRIGGER", // internal; enqueued by the scheduler tick, no n8n workflow of its own
};

export const BUILT_IN_ONLY_WORKFLOW_KEYS: readonly string[] = Object.keys(BUILT_IN_ONLY);

export function n8nRole(workflowKey: string): N8nRole {
  return BUILT_IN_ONLY[workflowKey] ?? "JOB_EXECUTOR";
}

export function supportsN8nExecutor(workflowKey: string): boolean {
  return n8nRole(workflowKey) === "JOB_EXECUTOR";
}

/** The executor a new job is stamped with: a built-in-only workflow always gets BUILT_IN, even if its row was misconfigured. */
export function effectiveExecutor(workflowKey: string, configured: string | null | undefined): Executor {
  return configured === "N8N" && supportsN8nExecutor(workflowKey) ? "N8N" : "BUILT_IN";
}

const REJECTION: Record<Exclude<N8nRole, "JOB_EXECUTOR">, string> = {
  SCHEDULER_TRIGGER:
    "This workflow supports only the built-in executor. Its n8n workflow is a scheduler trigger: it calls ClinicFlow's scheduler and never claims or executes jobs, so assigning n8n as the executor would leave its jobs unprocessed.",
  INBOUND_WEBHOOK:
    "This workflow supports only the built-in executor. Its n8n workflow handles inbound webhook orchestration: it forwards verified messages to ClinicFlow, which processes them on the built-in pipeline. It never claims or executes jobs, so n8n cannot be this workflow's authoritative executor.",
};

/** Throws VALIDATION_FAILED when `executor` cannot be the workflow's authoritative executor. Call before any write. */
export function assertExecutorAllowed(workflowKey: string, executor: Executor): void {
  const role = n8nRole(workflowKey);
  if (executor === "N8N" && role !== "JOB_EXECUTOR") {
    throw new AppError("VALIDATION_FAILED", REJECTION[role], { executor: [`N8N is not supported for ${role === "INBOUND_WEBHOOK" ? "inbound webhook" : "scheduler"} workflows.`], workflowKey, n8nRole: role });
  }
}
