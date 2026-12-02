import { authed, ok } from "@/lib/api/handler";
import { withUser } from "@/lib/db";

export const GET = authed({ permission: "automations:view" }, async (_req, ctx) => ok(await withUser(ctx.userId, (tx) => tx`
  select w.id, w.key, w.name, w.executor, w.is_enabled, w.trigger_description,
    (select count(*)::int from automation_executions e where e.workflow_id = w.id) as executions,
    (select count(*)::int from automation_executions e where e.workflow_id = w.id and e.status = 'SUCCEEDED') as succeeded,
    (select count(*)::int from automation_executions e where e.workflow_id = w.id and e.status = 'FAILED') as failed,
    (select max(started_at) from automation_executions e where e.workflow_id = w.id) as last_run
  from automation_workflows w where w.organization_id = ${ctx.orgId} order by w.key`)));
