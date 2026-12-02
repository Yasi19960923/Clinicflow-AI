import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ action: z.enum(["cancel", "approve", "complete", "retry"]) });

export const PATCH = authed<{ id: string }>({ permission: "followups:manage" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    const [f] = await tx<{ status: string }[]>`select status from follow_up_tasks where id = ${p.id} and organization_id = ${ctx.orgId} for update`;
    if (!f) throw new AppError("NOT_FOUND", "Follow-up not found.");
    const allowed: Record<string, string[]> = { cancel: ["SCHEDULED", "PENDING_APPROVAL", "FAILED"], approve: ["PENDING_APPROVAL"], complete: ["SCHEDULED", "PENDING_APPROVAL"], retry: ["FAILED", "SKIPPED"] };
    if (!allowed[b.action]!.includes(f.status)) throw new AppError("CONFLICT", `Cannot ${b.action} a ${f.status.toLowerCase()} follow-up.`);
    const next = { cancel: "CANCELLED", approve: "SCHEDULED", complete: "COMPLETED", retry: "SCHEDULED" }[b.action];
    await tx`update follow_up_tasks set status = ${next}, completed_at = case when ${next} = 'COMPLETED' then now() else completed_at end,
      due_at = case when ${b.action} = 'retry' then now() else due_at end, skip_reason = case when ${b.action} = 'retry' then null else skip_reason end where id = ${p.id}`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, `follow_up.${b.action}`, "follow_up_task", p.id, {}, ctx.correlationId);
  });
  return ok({ updated: true });
});
