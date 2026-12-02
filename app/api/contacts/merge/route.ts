import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ primaryId: z.string().uuid(), duplicateId: z.string().uuid(), confirm: z.literal(true) });

/**
 * Explicitly confirmed merge: re-points leads, conversations, appointments and
 * follow-ups to the primary contact and marks the duplicate as merged (kept for audit).
 */
export const POST = authed({ permission: "contacts:merge" }, async (req, ctx) => {
  const b = await readJson(req, schema);
  if (b.primaryId === b.duplicateId) throw new AppError("VALIDATION_FAILED", "Choose two different contacts.");
  await withUser(ctx.userId, async (tx) => {
    const both = await tx`select id from contacts where organization_id = ${ctx.orgId} and id in (${b.primaryId}, ${b.duplicateId}) and merged_into_id is null`;
    if (both.length !== 2) throw new AppError("NOT_FOUND", "Contacts not found.");
    await tx`update leads set contact_id = ${b.primaryId} where contact_id = ${b.duplicateId} and organization_id = ${ctx.orgId}`;
    await tx`update appointments set contact_id = ${b.primaryId} where contact_id = ${b.duplicateId} and organization_id = ${ctx.orgId}`;
    await tx`update follow_up_tasks set contact_id = ${b.primaryId} where contact_id = ${b.duplicateId} and organization_id = ${ctx.orgId}`;
    // Conversations: move unless it would create two open conversations on the same channel; then resolve the duplicate's.
    await tx`update conversations c set status = 'RESOLVED', resolved_at = now() where c.contact_id = ${b.duplicateId} and c.organization_id = ${ctx.orgId} and c.status not in ('RESOLVED','ARCHIVED')
      and exists (select 1 from conversations o where o.contact_id = ${b.primaryId} and o.channel = c.channel and o.status not in ('RESOLVED','ARCHIVED'))`;
    await tx`update conversations set contact_id = ${b.primaryId} where contact_id = ${b.duplicateId} and organization_id = ${ctx.orgId}`;
    const [dup] = await tx<{ phone_e164: string | null; email: string | null; whatsapp_wa_id: string | null }[]>`select phone_e164, email, whatsapp_wa_id from contacts where id = ${b.duplicateId}`;
    // Release the duplicate's unique identifiers first, then copy any missing ones onto the primary.
    await tx`update contacts set merged_into_id = ${b.primaryId}, archived_at = now(), phone_e164 = null, whatsapp_wa_id = null where id = ${b.duplicateId}`;
    await tx`update contacts set phone_e164 = coalesce(phone_e164, ${dup?.phone_e164 ?? null}), email = coalesce(email, ${dup?.email ?? null}),
      whatsapp_wa_id = coalesce(whatsapp_wa_id, ${dup?.whatsapp_wa_id ?? null}) where id = ${b.primaryId}`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "contact.merged", "contact", b.primaryId, { duplicateId: b.duplicateId }, ctx.correlationId);
  });
  return ok({ merged: true });
});
