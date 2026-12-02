import { NextResponse } from "next/server";
import { authed } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";

/** Data-subject export of one contact's records (JSON). Audited. */
export const GET = authed<{ id: string }>({ permission: "privacy:manage", rateLimit: { limit: 10, windowSeconds: 300 } }, async (_req, ctx, p) => {
  const data = await withUser(ctx.userId, async (tx) => {
    const [contact] = await tx`select id, full_name, phone_e164, email, preferred_language, created_at from contacts where id = ${p.id} and organization_id = ${ctx.orgId}`;
    if (!contact) throw notFound("Contact");
    const [preferences, consent, leads, appointments, messages] = await Promise.all([
      tx`select channel, marketing_opt_in, service_messages_opt_in, opted_out_at from contact_preferences where contact_id = ${p.id}`,
      tx`select channel, event_type, source, created_at from consent_events where contact_id = ${p.id} order by created_at`,
      tx`select reference, stage, source, created_at from leads where contact_id = ${p.id}`,
      tx`select a.reference, a.starts_at, a.status, s.name as service from appointments a join services s on s.id = a.service_id where a.contact_id = ${p.id}`,
      tx`select m.direction, m.body, m.created_at, c.channel from messages m join conversations c on c.id = m.conversation_id where c.contact_id = ${p.id} and m.direction <> 'INTERNAL' order by m.created_at`,
    ]);
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "privacy.contact_exported", "contact", p.id, {}, ctx.correlationId);
    return { exportedAt: new Date().toISOString(), contact, preferences, consent, leads, appointments, messages };
  });
  return new NextResponse(JSON.stringify(data, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="contact-${p.id}.json"`, "Cache-Control": "no-store" } });
});
