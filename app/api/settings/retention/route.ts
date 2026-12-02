import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ messageRetentionDays: z.number().int().min(7).max(3650), webhookPayloadRetentionDays: z.number().int().min(1).max(365), aiInteractionRetentionDays: z.number().int().min(7).max(3650), auditLogRetentionDays: z.number().int().min(90).max(3650) });

export const PATCH = authed({ permission: "privacy:manage" }, async (req, ctx) => {
  const b = await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    await tx`update retention_policies set message_retention_days = ${b.messageRetentionDays}, webhook_payload_retention_days = ${b.webhookPayloadRetentionDays},
      ai_interaction_retention_days = ${b.aiInteractionRetentionDays}, audit_log_retention_days = ${b.auditLogRetentionDays}, updated_at = now() where organization_id = ${ctx.orgId}`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "privacy.retention_updated", "retention_policy", ctx.orgId, b, ctx.correlationId);
  });
  return ok({ updated: true });
});
