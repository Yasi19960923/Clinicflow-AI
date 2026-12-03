import { withService, withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";
import { assertExecutorAllowed, type Executor } from "@/features/automations/executor-policy";

export type WorkflowSettingsChange = { isEnabled?: boolean; executor?: Executor };

/**
 * Enable/disable a workflow or switch its single authoritative executor; PENDING/FAILED jobs move with the executor.
 * The caller has already checked `automations:configure`. The workflow row is read and locked under RLS in the
 * caller's active organization, and the executor policy is checked BEFORE anything is written: a rejected change
 * leaves the workflow, its jobs and the audit log untouched. The database trigger
 * `app.enforce_workflow_executor()` is the backstop for any other write path.
 */
export async function updateWorkflowSettings(actor: { userId: string; orgId: string; correlationId: string }, workflowId: string, change: WorkflowSettingsChange): Promise<void> {
  await withUser(actor.userId, async (tx) => {
    const [w] = await tx<{ key: string }[]>`select key from automation_workflows where id = ${workflowId} and organization_id = ${actor.orgId} for update`;
    if (!w) throw notFound("Workflow");
    if (change.executor) assertExecutorAllowed(w.key, change.executor);
    await tx`update automation_workflows set is_enabled = coalesce(${change.isEnabled ?? null}, is_enabled), executor = coalesce(${change.executor ?? null}, executor)
      where id = ${workflowId} and organization_id = ${actor.orgId}`;
    await writeAudit(tx, actor.orgId, { userId: actor.userId }, "automation.workflow_updated", "automation_workflow", workflowId, change, actor.correlationId);
    if (change.executor) {
      const executor = change.executor;
      // Jobs are not writable under RLS; service context, scoped to the org and workflow verified above.
      await withService((s) => s`update jobs set executor = ${executor} where organization_id = ${actor.orgId} and workflow_key = ${w.key} and status in ('PENDING','FAILED')`);
    }
  });
}
