import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError, notFound } from "@/lib/api/errors";
import { sendOutbound } from "@/features/conversations/messaging";
import type { Channel } from "@/features/conversations/policy";

const schema = z.object({
  kind: z.enum(["REPLY", "NOTE"]),
  body: z.string().trim().min(1).max(4000).optional(),
  templateKey: z.string().regex(/^[a-z0-9_]{2,64}$/).optional(),
  takeOver: z.boolean().default(true),
});

/**
 * Human agent reply or internal note. A reply takes ownership from the AI
 * (owner_type=HUMAN) inside a locked transaction, so the AI cannot reply
 * concurrently. The messaging policy (consent, WhatsApp window, templates) applies.
 */
export const POST = authed<{ id: string }>({ permission: "inbox:reply", rateLimit: { limit: 60, windowSeconds: 60 } }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  if (!b.body && !b.templateKey) throw new AppError("VALIDATION_FAILED", "Message body or template is required.");
  const conv = await withUser(ctx.userId, async (tx) => {
    const [c] = await tx<{ id: string; contact_id: string; channel: string; contact_name: string }[]>`
      select c.id, c.contact_id, c.channel, ct.full_name as contact_name from conversations c join contacts ct on ct.id = c.contact_id
      where c.id = ${p.id} and c.organization_id = ${ctx.orgId} for update of c`;
    if (!c) throw notFound("Conversation");
    if (b.kind === "NOTE") {
      const [m] = await tx`insert into messages (organization_id, conversation_id, direction, sender_type, sender_user_id, body, content_type)
        values (${ctx.orgId}, ${p.id}, 'INTERNAL', 'AGENT', ${ctx.userId}, ${b.body!}, 'NOTE') returning id`;
      return { ...c, noteId: m!.id as string };
    }
    if (b.takeOver) {
      await tx`update conversations set owner_type = 'HUMAN', pending_action = null, unread_count = 0,
        assigned_to = coalesce(assigned_to, ${ctx.userId}), status = case when status in ('OPEN','WAITING_FOR_CUSTOMER','RESOLVED') then 'ASSIGNED' else status end
        where id = ${p.id}`;
    }
    return { ...c, noteId: null };
  });
  if (b.kind === "NOTE") return ok({ messageId: conv.noteId }, { status: 201 });
  const r = await sendOutbound({
    orgId: ctx.orgId, contactId: conv.contact_id, channel: conv.channel as Channel, kind: "REPLY", senderType: "AGENT", senderUserId: ctx.userId,
    conversationId: p.id, body: b.body, template: b.templateKey ? { key: b.templateKey, vars: { first_name: conv.contact_name.split(" ")[0] ?? "" } } : undefined,
    idempotencyKey: `agent:${ctx.correlationId}`, correlationId: ctx.correlationId,
  });
  if (r.status === "BLOCKED") {
    const msg = r.reason === "OUTSIDE_SERVICE_WINDOW" ? "The 24-hour WhatsApp customer service window has closed. Send an approved template instead." : r.reason === "OPTED_OUT" ? "This customer opted out of messages on this channel." : `Message blocked by messaging policy (${r.reason}).`;
    throw new AppError("POLICY_BLOCKED", msg, { reason: r.reason });
  }
  if (r.status === "FAILED") throw new AppError("UNAVAILABLE", `The channel provider rejected the message (${r.errorCode}). It can be retried.`);
  return ok({ messageId: r.messageId, deliverySource: r.source }, { status: 201 });
});
