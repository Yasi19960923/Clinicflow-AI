import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError, notFound } from "@/lib/api/errors";
import { can } from "@/lib/permissions";
import { listMessages } from "@/features/conversations/queries";
import { emitEvent } from "@/features/automations/outbox";
import { writeAudit } from "@/features/audit/log";

type P = { id: string };

/** Conversation state + messages (incremental with ?after=ISO). Used for polling when Realtime is not configured. */
export const GET = authed<P>({ permission: "inbox:read", rateLimit: { limit: 600, windowSeconds: 60 } }, async (req, ctx, p) => {
  const afterRaw = req.nextUrl.searchParams.get("after");
  const after = afterRaw && !Number.isNaN(Date.parse(afterRaw)) ? new Date(afterRaw) : undefined;
  return withUser(ctx.userId, async (tx) => {
    const [c] = await tx`select id, status, owner_type, assigned_to, priority, pending_action is not null as has_pending from conversations where id = ${p.id} and organization_id = ${ctx.orgId}`;
    if (!c) throw notFound("Conversation");
    return ok({ conversation: c, messages: await listMessages(tx, ctx.orgId, p.id, after) });
  });
});

const patchSchema = z.object({
  status: z.enum(["OPEN", "RESOLVED", "ARCHIVED", "WAITING_FOR_CUSTOMER"]).optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  markRead: z.boolean().optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
});

export const PATCH = authed<P>({ permission: "inbox:reply" }, async (req, ctx, p) => {
  const b = await readJson(req, patchSchema);
  if (b.assignedTo !== undefined && !can(ctx.role, "inbox:assign") && b.assignedTo !== ctx.userId) throw new AppError("FORBIDDEN", "You can only assign conversations to yourself.");
  await withUser(ctx.userId, async (tx) => {
    const [c] = await tx<{ status: string; owner_type: string }[]>`select status, owner_type from conversations where id = ${p.id} and organization_id = ${ctx.orgId} for update`;
    if (!c) throw notFound("Conversation");
    if (b.markRead) await tx`update conversations set unread_count = 0 where id = ${p.id}`;
    if (b.priority) await tx`update conversations set priority = ${b.priority} where id = ${p.id}`;
    if (b.assignedTo !== undefined) {
      if (b.assignedTo) {
        const [m] = await tx`select 1 from organization_memberships where organization_id = ${ctx.orgId} and user_id = ${b.assignedTo} and status = 'ACTIVE' and role <> 'VIEWER'`;
        if (!m) throw new AppError("VALIDATION_FAILED", "Assignee must be an active staff member.");
      }
      await tx`update conversations set assigned_to = ${b.assignedTo}, status = case when ${b.assignedTo}::uuid is not null and status = 'OPEN' then 'ASSIGNED' else status end where id = ${p.id}`;
      await tx`insert into conversation_assignments (organization_id, conversation_id, assigned_to, assigned_by) values (${ctx.orgId}, ${p.id}, ${b.assignedTo}, ${ctx.userId})`;
      await tx`update human_handovers set assigned_to = ${b.assignedTo}, status = 'ASSIGNED', assigned_at = now() where conversation_id = ${p.id} and status = 'PENDING' and ${b.assignedTo}::uuid is not null`;
    }
    if (b.status === "RESOLVED") {
      const [h] = await tx<{ n: number }[]>`select count(*)::int as n from human_handovers where conversation_id = ${p.id} and status in ('PENDING','ASSIGNED')`;
      if ((h?.n ?? 0) > 0) throw new AppError("CONFLICT", "Resolve the open handover first (Handover → Resolve).");
      const [human] = await tx<{ n: number }[]>`select count(*)::int as n from messages where conversation_id = ${p.id} and sender_type = 'AGENT'`;
      await tx`update conversations set status = 'RESOLVED', resolved_at = now(), resolved_by_ai = ${(human?.n ?? 0) === 0 && c.owner_type === "AI"}, unread_count = 0, pending_action = null where id = ${p.id}`;
      await emitEvent(tx, { orgId: ctx.orgId, type: "conversation.resolved", aggregateType: "conversation", aggregateId: p.id, idempotencyKey: `conversation.resolved:${p.id}:${Date.now()}`, correlationId: ctx.correlationId });
    } else if (b.status) {
      await tx`update conversations set status = ${b.status}, resolved_at = case when ${b.status} = 'OPEN' then null else resolved_at end where id = ${p.id}`;
    }
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "conversation.updated", "conversation", p.id, { fields: Object.keys(b) }, ctx.correlationId);
  });
  return ok({ updated: true });
});
