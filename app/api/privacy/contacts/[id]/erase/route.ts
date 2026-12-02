import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ confirm: z.literal("ERASE") });

/**
 * Erasure by anonymization: identifiers removed, message bodies redacted,
 * future messaging cancelled. Aggregate counts and the audit trail remain.
 * Backups and provider-side copies are NOT covered (see privacy docs).
 */
export const POST = authed<{ id: string }>({ permission: "privacy:manage", rateLimit: { limit: 10, windowSeconds: 300 } }, async (req, ctx, p) => {
  await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    const r = await tx`update contacts set full_name = 'Erased contact', phone_e164 = null, email = null, whatsapp_wa_id = null, instagram_id = null, facebook_psid = null, archived_at = now()
      where id = ${p.id} and organization_id = ${ctx.orgId} returning id`;
    if (!r.length) throw notFound("Contact");
    await tx`update messages set body = '[erased]' where organization_id = ${ctx.orgId} and conversation_id in (select id from conversations where contact_id = ${p.id})`;
    await tx`update conversations set last_message_preview = '[erased]', summary = null, status = 'ARCHIVED' where contact_id = ${p.id}`;
    await tx`update follow_up_tasks set status = 'CANCELLED', skip_reason = 'Contact erased' where contact_id = ${p.id} and status in ('SCHEDULED','PENDING_APPROVAL')`;
    await tx`update lead_notes set body = '[erased]' where lead_id in (select id from leads where contact_id = ${p.id})`;
    await tx`update contact_preferences set marketing_opt_in = false, service_messages_opt_in = false, opted_out_at = now() where contact_id = ${p.id}`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "privacy.contact_erased", "contact", p.id, {}, ctx.correlationId);
  });
  return ok({ erased: true });
});
