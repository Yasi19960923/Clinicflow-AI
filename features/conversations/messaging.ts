import { randomUUID } from "node:crypto";
import { withService, type Tx } from "@/lib/db";
import { liveMessagingAllowed } from "@/lib/env";
import { log } from "@/lib/observability/logger";
import { getWhatsAppProvider } from "@/integrations/whatsapp/provider";
import { getEmailProvider } from "@/integrations/email/provider";
import { getSocialProvider } from "@/integrations/social/provider";
import type { SendResult } from "@/integrations/types";
import { evaluateOutboundPolicy, renderTemplate, type Channel, type OutboundKind } from "@/features/conversations/policy";

export type OutboundRequest = {
  orgId: string;
  contactId: string;
  channel: Channel;
  kind: OutboundKind;
  senderType: "AI" | "AGENT" | "SYSTEM";
  senderUserId?: string | null;
  body?: string;
  template?: { key: string; vars: Record<string, string> };
  conversationId?: string;
  idempotencyKey: string;
  correlationId?: string | null;
  aiInteractionId?: string | null;
  simulateFailure?: boolean;
  /** AI messages are blocked while a human owns the conversation, except the handover notice itself. */
  bypassOwnershipLock?: boolean;
};

export type OutboundResult =
  | { status: "SENT"; messageId: string; source: "PROVIDER" | "SIMULATED" | "INTERNAL"; duplicate?: boolean }
  | { status: "BLOCKED"; reason: string }
  | { status: "FAILED"; messageId: string; errorCode: string; retryable: boolean };

/** Find or create the open conversation for a contact on a channel. */
export async function ensureConversation(tx: Tx, orgId: string, contactId: string, channel: Channel): Promise<string> {
  const [existing] = await tx<{ id: string }[]>`
    select id from conversations where organization_id = ${orgId} and contact_id = ${contactId} and channel = ${channel}
      and status not in ('RESOLVED','ARCHIVED') limit 1`;
  if (existing) return existing.id;
  const [created] = await tx<{ id: string }[]>`
    insert into conversations (organization_id, contact_id, channel) values (${orgId}, ${contactId}, ${channel})
    on conflict do nothing returning id`;
  if (created) return created.id;
  const [again] = await tx<{ id: string }[]>`
    select id from conversations where organization_id = ${orgId} and contact_id = ${contactId} and channel = ${channel}
      and status not in ('RESOLVED','ARCHIVED') limit 1`;
  return again!.id;
}

/**
 * Send an outbound message through the channel provider after the messaging
 * policy check (consent, opt-out, WhatsApp 24h window, template approval).
 * Idempotent per (org, idempotencyKey). In demo mode only simulated providers
 * are used and delivery is labeled SIMULATED — never provider-confirmed.
 */
export async function sendOutbound(req: OutboundRequest): Promise<OutboundResult> {
  const prepared = await withService(async (tx) => {
    const [dup] = await tx<{ id: string; delivery_status: string; delivery_source: string }[]>`
      select id, delivery_status, delivery_source from messages where organization_id = ${req.orgId} and idempotency_key = ${req.idempotencyKey}`;
    if (dup) return { kind: "duplicate" as const, id: dup.id, source: dup.delivery_source };

    const [contact] = await tx<{ id: string; full_name: string; phone_e164: string | null; email: string | null; whatsapp_wa_id: string | null; instagram_id: string | null; facebook_psid: string | null; preferred_language: string; last_inbound_at: Date | null }[]>`
      select id, full_name, phone_e164, email, whatsapp_wa_id, instagram_id, facebook_psid, preferred_language, last_inbound_at
      from contacts where id = ${req.contactId} and organization_id = ${req.orgId}`;
    if (!contact) return { kind: "blocked" as const, reason: "CONTACT_NOT_FOUND" };
    const conversationId = req.conversationId ?? (await ensureConversation(tx, req.orgId, req.contactId, req.channel));
    // Lock the conversation row: serializes AI vs human replies (AI ownership lock).
    const [conv] = await tx<{ last_inbound_at: Date | null; owner_type: string }[]>`
      select last_inbound_at, owner_type from conversations where id = ${conversationId} and organization_id = ${req.orgId} for update`;
    if (req.senderType === "AI" && conv?.owner_type === "HUMAN" && !req.bypassOwnershipLock) return { kind: "blocked" as const, reason: "HUMAN_OWNS_CONVERSATION" };
    const [pref] = await tx<{ marketing_opt_in: boolean; service_messages_opt_in: boolean; opted_out_at: Date | null }[]>`
      select marketing_opt_in, service_messages_opt_in, opted_out_at from contact_preferences where contact_id = ${req.contactId} and channel = ${req.channel}`;

    let template: { key: string; providerApproved: boolean; providerName: string | null; body: string } | null = null;
    const lang = contact.preferred_language === "ar" ? "ar" : "en";
    if (req.template) {
      const [t] = await tx<{ key: string; provider_approved: boolean; provider_template_name: string | null; body: string }[]>`
        select key, provider_approved, provider_template_name, body from communication_templates
        where organization_id = ${req.orgId} and key = ${req.template.key} and language = ${lang} and channel in (${req.channel}, 'ANY') and is_active
        order by (channel = ${req.channel}) desc limit 1`;
      if (t) template = { key: t.key, providerApproved: t.provider_approved, providerName: t.provider_template_name, body: t.body };
    }
    const decision = evaluateOutboundPolicy({
      channel: req.channel, kind: req.kind, now: new Date(), lastInboundAt: conv?.last_inbound_at ?? contact.last_inbound_at,
      preference: pref ? { marketingOptIn: pref.marketing_opt_in, serviceOptIn: pref.service_messages_opt_in, optedOutAt: pref.opted_out_at } : null,
      template: template ? { key: template.key, providerApproved: template.providerApproved } : null,
      liveMode: liveMessagingAllowed(),
    });
    if (!decision.allowed) return { kind: "blocked" as const, reason: decision.reason };
    const body = template ? renderTemplate(template.body, req.template?.vars ?? {}) : (req.body ?? "").slice(0, 4096);
    if (!body) return { kind: "blocked" as const, reason: "EMPTY_MESSAGE" };

    const messageId = randomUUID();
    await tx`insert into messages (id, organization_id, conversation_id, direction, sender_type, sender_user_id, body, content_type, template_key, language,
        delivery_status, delivery_source, idempotency_key, ai_interaction_id, correlation_id)
      values (${messageId}, ${req.orgId}, ${conversationId}, 'OUTBOUND', ${req.senderType}, ${req.senderUserId ?? null}, ${body},
        ${template ? "TEMPLATE" : "TEXT"}, ${template?.key ?? null}, ${lang}, 'QUEUED', 'INTERNAL', ${req.idempotencyKey}, ${req.aiInteractionId ?? null}, ${req.correlationId ?? null}::uuid)`;
    await tx`update conversations set last_message_at = now(), last_message_preview = ${body.slice(0, 140)},
        first_response_at = coalesce(first_response_at, case when ${req.senderType} <> 'SYSTEM' then now() end),
        status = case when status in ('OPEN') and ${req.senderType} = 'AI' then 'WAITING_FOR_CUSTOMER' else status end
      where id = ${conversationId}`;
    return { kind: "ready" as const, messageId, conversationId, contact, body, template, lang };
  });

  if (prepared.kind === "duplicate") return { status: "SENT", messageId: prepared.id, source: prepared.source as "SIMULATED", duplicate: true };
  if (prepared.kind === "blocked") {
    log.info("messaging.blocked", { orgId: req.orgId, channel: req.channel, reason: prepared.reason });
    return { status: "BLOCKED", reason: prepared.reason };
  }

  // Provider call happens outside the DB transaction.
  let result: SendResult;
  const { contact, body, template } = prepared;
  switch (req.channel) {
    case "WHATSAPP": {
      const wa = getWhatsAppProvider({ failNext: req.simulateFailure });
      const to = contact.whatsapp_wa_id ?? contact.phone_e164?.replace("+", "") ?? "";
      result = template?.providerName && wa.mode === "LIVE"
        ? await wa.sendTemplateMessage(to, template.providerName, prepared.lang, Object.values(req.template?.vars ?? {}))
        : await wa.sendTextMessage(to, body);
      break;
    }
    case "EMAIL":
      result = contact.email
        ? await getEmailProvider().send({ organizationId: req.orgId, to: contact.email, subject: "Message from your clinic", text: body, purpose: req.kind })
        : { ok: false, errorCode: "NO_EMAIL_ADDRESS", retryable: false, source: "SIMULATED" };
      break;
    case "INSTAGRAM":
    case "FACEBOOK":
      result = await getSocialProvider().sendReply(req.channel, contact.instagram_id ?? contact.facebook_psid ?? "unknown", body);
      break;
    case "WEBSITE":
    default:
      // Website chat: the message is delivered when the widget fetches it.
      result = { ok: true, externalId: `web_${prepared.messageId}`, source: "SIMULATED", status: "DELIVERED" };
      break;
  }

  await withService(async (tx) => {
    if (result.ok) {
      const source = req.channel === "WEBSITE" ? "INTERNAL" : result.source;
      await tx`update messages set delivery_status = ${result.status}, delivery_source = ${source}, external_message_id = ${result.externalId}
               where id = ${prepared.messageId}`;
      await tx`insert into message_delivery_events (organization_id, message_id, status, source, dedup_key)
               values (${req.orgId}, ${prepared.messageId}, ${result.status}, ${result.source}, ${`${result.externalId}:${result.status}`})
               on conflict do nothing`;
    } else {
      await tx`update messages set delivery_status = 'FAILED', delivery_source = ${result.source} where id = ${prepared.messageId}`;
      await tx`insert into message_delivery_events (organization_id, message_id, status, source, error_code, dedup_key)
               values (${req.orgId}, ${prepared.messageId}, 'FAILED', ${result.source}, ${result.errorCode}, ${`${prepared.messageId}:FAILED:${Date.now()}`})`;
    }
  });
  if (!result.ok) return { status: "FAILED", messageId: prepared.messageId, errorCode: result.errorCode, retryable: result.retryable };
  return { status: "SENT", messageId: prepared.messageId, source: req.channel === "WEBSITE" ? "INTERNAL" : result.source };
}
