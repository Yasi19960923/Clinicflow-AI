import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser, withService } from "@/lib/db";
import { AppError, forbidden, notFound } from "@/lib/api/errors";
import { can } from "@/lib/permissions";
import { requestHandover } from "@/features/conversations/pipeline";
import { writeAudit } from "@/features/audit/log";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("request"), reason: z.enum(["CUSTOMER_REQUEST", "COMPLAINT", "CLINICAL_QUESTION", "UNVERIFIED_INFORMATION", "FAILED_OPERATION"]), summary: z.string().trim().max(300).default("") }),
  z.object({ action: z.literal("resolve"), note: z.string().trim().max(500).default(""), reactivateAi: z.boolean().default(false) }),
  z.object({ action: z.literal("reactivate_ai") }),
]);

/** Handover lifecycle: request, resolve (optionally re-enable AI), explicit AI reactivation. */
export const POST = authed<{ id: string }>({ permission: "inbox:reply" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  const [conv] = await withUser(ctx.userId, (tx) => tx<{ id: string }[]>`select id from conversations where id = ${p.id} and organization_id = ${ctx.orgId}`);
  if (!conv) throw notFound("Conversation");
  if (b.action === "request") {
    await withService((tx) => requestHandover(tx, ctx.orgId, p.id, b.reason, b.summary || `Requested by staff: ${b.reason.toLowerCase()}`, "AGENT", ctx.correlationId));
    return ok({ requested: true });
  }
  if (!can(ctx.role, "handover:resolve")) throw forbidden();
  await withUser(ctx.userId, async (tx) => {
    const [h] = await tx<{ id: string; requires_clinician: boolean }[]>`select id, requires_clinician from human_handovers where conversation_id = ${p.id} and status in ('PENDING','ASSIGNED') for update`;
    if (b.action === "resolve") {
      if (!h) throw new AppError("CONFLICT", "There is no open handover for this conversation.");
      if (h.requires_clinician && !can(ctx.role, "handover:clinical")) throw forbidden("Clinical handovers must be resolved by authorized staff.");
      await tx`update human_handovers set status = 'RESOLVED', resolved_at = now(), resolved_by = ${ctx.userId}, resolution_note = ${b.note || null}, ai_reactivated = ${b.reactivateAi} where id = ${h.id}`;
      await tx`update conversations set status = 'OPEN', owner_type = ${b.reactivateAi ? "AI" : "HUMAN"} where id = ${p.id}`;
    } else {
      if (h) throw new AppError("CONFLICT", "Resolve the open handover before returning the conversation to AI.");
      await tx`update conversations set owner_type = 'AI', ai_unknown_streak = 0 where id = ${p.id}`;
    }
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, b.action === "resolve" ? "handover.resolved" : "conversation.ai_reactivated", "conversation", p.id, { reactivateAi: b.action === "reactivate_ai" || (b.action === "resolve" && b.reactivateAi) }, ctx.correlationId);
  });
  return ok({ updated: true });
});
