import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";
import { assertExecutorAllowed } from "@/features/automations/executor-policy";

const schema = z.object({ isEnabled: z.boolean().optional(), executor: z.enum(["BUILT_IN", "N8N"]).optional() });

/** Enable/disable a workflow or switch its single authoritative executor. Pending jobs move with it. */
export const PATCH = authed<{ id: string }>({ permission: "automations:configure" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    const [current] = await tx<{ key: string }[]>`select key from automation_workflows where id = ${p.id} and organization_id = ${ctx.orgId}`;
    if (!current) throw notFound("Workflow");
    if (b.executor) assertExecutorAllowed(current.key, b.executor);
    const [w] = await tx<{ key: string }[]>`update automation_workflows set is_enabled = coalesce(${b.isEnabled ?? null}, is_enabled), executor = coalesce(${b.executor ?? null}, executor)
      where id = ${p.id} and organization_id = ${ctx.orgId} returning key`;
    if (!w) throw notFound("Workflow");
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "automation.workflow_updated", "automation_workflow", p.id, b, ctx.correlationId);
    if (b.executor) {
      const { withService } = await import("@/lib/db");
      await withService((s) => s`update jobs set executor = ${b.executor!} where organization_id = ${ctx.orgId} and workflow_key = ${w.key} and status in ('PENDING','FAILED')`);
    }
  });
  return ok({ updated: true });
});
