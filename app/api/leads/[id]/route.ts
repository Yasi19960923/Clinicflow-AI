import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError, forbidden, notFound } from "@/lib/api/errors";
import { can } from "@/lib/permissions";
import { changeLeadStage, overrideScore, LEAD_STAGES } from "@/features/leads/service";
import { writeAudit } from "@/features/audit/log";

type P = { id: string };
const id = z.string().uuid();

export const GET = authed<P>({ permission: "leads:read" }, async (_req, ctx, p) => {
  if (!id.safeParse(p.id).success) throw notFound("Lead");
  const lead = await withUser(ctx.userId, async (tx) => {
    const [l] = await tx`select l.*, c.full_name as contact_name, c.phone_e164, c.email from leads l join contacts c on c.id = l.contact_id where l.id = ${p.id} and l.organization_id = ${ctx.orgId}`;
    if (!l) return null;
    const [history, score, notes] = await Promise.all([
      tx`select from_stage, to_stage, change_source, created_at from lead_stage_history where lead_id = ${p.id} order by created_at`,
      tx`select rule_key, points, reason, score_after, created_at from lead_score_events where lead_id = ${p.id} order by created_at`,
      tx`select id, body, created_at from lead_notes where lead_id = ${p.id} order by created_at desc`,
    ]);
    return { ...l, history, score, notes };
  });
  if (!lead) throw notFound("Lead");
  return ok(lead);
});

const patchSchema = z.object({
  stage: z.enum(LEAD_STAGES).optional(),
  lostReason: z.string().trim().max(200).optional().nullable(),
  assignedTo: z.string().uuid().nullable().optional(),
  serviceId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  nextFollowUpAt: z.string().datetime().nullable().optional(),
  archived: z.boolean().optional(),
  scoreOverride: z.object({ value: z.number().int().min(0).max(100).nullable(), reason: z.string().trim().min(3).max(200) }).optional(),
  tagIds: z.array(z.string().uuid()).max(20).optional(),
});

export const PATCH = authed<P>({ permission: "leads:write" }, async (req, ctx, p) => {
  if (!id.safeParse(p.id).success) throw notFound("Lead");
  const b = await readJson(req, patchSchema);
  if (b.scoreOverride && !can(ctx.role, "leads:score_override")) throw forbidden("Only managers can override scores.");
  await withUser(ctx.userId, async (tx) => {
    const [exists] = await tx`select 1 from leads where id = ${p.id} and organization_id = ${ctx.orgId}`;
    if (!exists) throw notFound("Lead");
    if (b.stage) await changeLeadStage(tx, ctx.orgId, p.id, b.stage, { userId: ctx.userId, source: "USER" }, { lostReason: b.lostReason, correlationId: ctx.correlationId });
    if (b.assignedTo !== undefined) {
      if (b.assignedTo) {
        const [m] = await tx`select 1 from organization_memberships where organization_id = ${ctx.orgId} and user_id = ${b.assignedTo} and status = 'ACTIVE'`;
        if (!m) throw new AppError("VALIDATION_FAILED", "Assignee must be an active team member.");
      }
      await tx`update leads set assigned_to = ${b.assignedTo} where id = ${p.id}`;
      await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "lead.assigned", "lead", p.id, { assignedTo: b.assignedTo }, ctx.correlationId);
    }
    if (b.serviceId !== undefined) await tx`update leads set service_id = ${b.serviceId} where id = ${p.id}`;
    if (b.branchId !== undefined) await tx`update leads set branch_id = ${b.branchId} where id = ${p.id}`;
    if (b.nextFollowUpAt !== undefined) await tx`update leads set next_follow_up_at = ${b.nextFollowUpAt ? new Date(b.nextFollowUpAt) : null} where id = ${p.id}`;
    if (b.archived !== undefined) {
      await tx`update leads set archived_at = ${b.archived ? new Date() : null} where id = ${p.id}`;
      await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, b.archived ? "lead.archived" : "lead.restored", "lead", p.id, {}, ctx.correlationId);
    }
    if (b.scoreOverride) await overrideScore(tx, ctx.orgId, p.id, b.scoreOverride.value, b.scoreOverride.reason, ctx.userId);
    if (b.tagIds) {
      await tx`delete from lead_tags where lead_id = ${p.id} and organization_id = ${ctx.orgId}`;
      for (const t of b.tagIds) await tx`insert into lead_tags (organization_id, lead_id, tag_id) values (${ctx.orgId}, ${p.id}, ${t}) on conflict do nothing`;
    }
  });
  return ok({ updated: true });
});
