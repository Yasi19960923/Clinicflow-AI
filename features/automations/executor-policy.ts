import { AppError } from "@/lib/api/errors";

/**
 * Workflows whose n8n counterpart only ticks `/api/internal/scheduler` and never
 * claims jobs through `/api/internal/jobs/claim`. Their jobs are processed by the
 * built-in executor only, so switching them to `N8N` would strand them in PENDING.
 * Keep in sync with `SCHEDULER_WORKFLOWS` in `scripts/n8n-schedule.mjs` (checked in
 * tests/unit/executor-policy.test.ts). Pure: no I/O.
 */
export const BUILT_IN_ONLY_WORKFLOW_KEYS: readonly string[] = [
  "wf04_appointment_reminder",
  "wf06_lead_follow_up",
  "wf09_daily_operations_summary",
  "wf10_integration_failure_recovery",
  "system_retention",
];

export function supportsN8nExecutor(workflowKey: string): boolean {
  return !BUILT_IN_ONLY_WORKFLOW_KEYS.includes(workflowKey);
}

/** Throws VALIDATION_FAILED when `executor` cannot process the workflow's jobs. */
export function assertExecutorAllowed(workflowKey: string, executor: "BUILT_IN" | "N8N"): void {
  if (executor === "N8N" && !supportsN8nExecutor(workflowKey)) {
    throw new AppError(
      "VALIDATION_FAILED",
      "This workflow runs on the built-in executor only: its n8n workflow triggers the ClinicFlow scheduler and does not claim jobs, so switching it to n8n would leave its jobs unprocessed.",
      { executor: ["N8N is not supported for scheduler workflows."] },
    );
  }
}
