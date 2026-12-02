/**
 * Inbound message pipeline — shared by the live WhatsApp webhook, the WhatsApp
 * simulator, the website widget, email and social simulations. This is the
 * built-in executor of Workflow 01 (Incoming Message).
 */
import { randomUUID } from "node:crypto";
import { withService, type Tx } from "@/lib/db";
import { log, errorCode } from "@/lib/observability/logger";
import { emitEvent } from "@/features/automations/outbox";
import { recordExecution } from "@/features/automations/executions";
import { runAgentTurn, type AgentTurnResult } from "@/features/ai-agent/agent";
import { applyScoringRules, changeLeadStage, createLead, type LeadSource } from "@/features/leads/service";
import { rulesForIntent } from "@/features/leads/scoring";
import { ensureConversation, sendOutbound, type OutboundResult } from "@/features/conversations/messaging";
import { isOptOutMessage, type Channel } from "@/features/conversations/policy";
import { normalizeEmail, normalizePhone } from "@/features/contacts/phone";
import type { HandoverReason } from "@/features/ai-agent/schemas";

export type InboundIdentity = { contactId?: string; waId?: string; phone?: string | null; email?: string | null; name?: string | null; instagramId?: string; facebookPsid?: string };

export type InboundInput = {
  orgId: string;
  channel: Channel;
  identity: InboundIdentity;
  text: string;
  externalId?: string | null;
  receivedAt?: Date;
  correlationId?: string;
  utm?: { source?: string | null; medium?: string | null; campaign?: string | null };
  simulateSendFailure?: boolean;
};

export type InboundResult = {
  duplicate: boolean;
  conversationId: string;
  contactId: string;
  messageId: string | null;
  agent: Pick<AgentTurnResult, "decision" | "outcome" | "executed" | "provider"> | null;
  reply: OutboundResult | null;
  humanOwned: boolean;
};

async function resolveContact(tx: Tx, orgId: string, channel: Channel, id: InboundIdentity): Promise<string> {
  if (id.contactId) {
    const [c] = await tx<{ id: string }[]>`select id from contacts where id = ${id.contactId} and organization_id = ${orgId}`;
    if (c) return c.id;
  }
  const phone = normalizePhone(id.phone ?? (id.waId ? `+${id.waId}` : null));
  const email = normalizeEmail(id.email);
  const [existing] = await tx<{ id: string }[]>`
    select id from contacts where organization_id = ${orgId} and merged_into_id is null and archived_at is null and (
      (${id.waId ?? null}::text is not null and whatsapp_wa_id = ${id.waId ?? null}) or
      (${phone}::text is not null and phone_e164 = ${phone}) or
      (${email}::text is not null and lower(email) = ${email}) or
      (${id.instagramId ?? null}::text is not null and instagram_id = ${id.instagramId ?? null}) or
      (${id.facebookPsid ?? null}::text is not null and facebook_psid = ${id.facebookPsid ?? null})
    ) order by created_at limit 1`;
  if (existing) return existing.id;
  const name = (id.name ?? "").trim().slice(0, 120) || (channel === "WEBSITE" ? "Website visitor" : "New contact");
  const [created] = await tx<{ id: string }[]>`
    insert into contacts (organization_id, full_name, phone_e164, email, whatsapp_wa_id, instagram_id, facebook_psid, preferred_channel)
    values (${orgId}, ${name}, ${phone}, ${email}, ${id.waId ?? null}, ${id.instagramId ?? null}, ${id.facebookPsid ?? null}, ${channel})
    returning id`;
  await tx`insert into contact_preferences (organization_id, contact_id, channel, marketing_opt_in, service_messages_opt_in)
           values (${orgId}, ${created!.id}, ${channel}, false, true) on conflict do nothing`;
  return created!.id;
}

export async function requestHandover(tx: Tx, orgId: string, conversationId: string, reason: HandoverReason, summary: string, requestedBy: "AI" | "CUSTOMER" | "AGENT" | "SYSTEM", correlationId?: string) {
  const priority = reason === "URGENT_HEALTH_CONCERN" ? "URGENT" : ["CLINICAL_QUESTION", "COMPLAINT"].includes(reason) ? "HIGH" : "NORMAL";
  const [h] = await tx<{ id: string }[]>`
    insert into human_handovers (organization_id, conversation_id, reason, priority, summary, requires_clinician, requested_by)
    values (${orgId}, ${conversationId}, ${reason}, ${priority}, ${summary.slice(0, 500)}, ${["CLINICAL_QUESTION", "URGENT_HEALTH_CONCERN"].includes(reason)}, ${requestedBy})
    on conflict do nothing returning id`;
  await tx`update conversations set owner_type = 'HUMAN', status = 'HUMAN_HANDOVER', priority = ${priority === "URGENT" ? "URGENT" : priority === "HIGH" ? "HIGH" : "NORMAL"},
           summary = ${summary.slice(0, 500)}, pending_action = null where id = ${conversationId} and organization_id = ${orgId}`;
  if (h) await emitEvent(tx, { orgId, type: "conversation.handover_requested", aggregateType: "conversation", aggregateId: conversationId, payload: { handoverId: h.id, reason }, idempotencyKey: `handover:${h.id}`, correlationId });
  return h?.id ?? null;
}

export async function recordOptOut(tx: Tx, orgId: string, contactId: string, channel: Channel, source: string, actorUserId: string | null = null, correlationId?: string) {
  await tx`insert into contact_preferences (organization_id, contact_id, channel, marketing_opt_in, service_messages_opt_in, opted_out_at)
           values (${orgId}, ${contactId}, ${channel}, false, false, now())
           on conflict (contact_id, channel) do update set marketing_opt_in = false, service_messages_opt_in = false, opted_out_at = now()`;
  await tx`insert into consent_events (organization_id, contact_id, channel, event_type, source, recorded_by) values (${orgId}, ${contactId}, ${channel}, 'OPT_OUT', ${source}, ${actorUserId})`;
  await emitEvent(tx, { orgId, type: "contact.opted_out", aggregateType: "contact", aggregateId: contactId, payload: { contactId, channel }, idempotencyKey: `optout:${contactId}:${channel}:${Date.now()}`, correlationId });
}

const CHANNEL_SOURCE: Record<Channel, LeadSource> = { WEBSITE: "WEBSITE", WHATSAPP: "WHATSAPP", EMAIL: "EMAIL", INSTAGRAM: "INSTAGRAM", FACEBOOK: "FACEBOOK" };

export async function processInboundMessage(input: InboundInput): Promise<InboundResult> {
  const correlationId = input.correlationId ?? randomUUID();
  const started = new Date();
  const text = input.text.trim().slice(0, 4096);
  const steps: Array<{ step: string; status: string; detail?: string }> = [];

  const stage1 = await withService(async (tx) => {
    const contactId = await resolveContact(tx, input.orgId, input.channel, input.identity);
    steps.push({ step: "resolve_contact", status: "ok" });
    const conversationId = await ensureConversation(tx, input.orgId, contactId, input.channel);
    const [msg] = await tx<{ id: string }[]>`
      insert into messages (organization_id, conversation_id, direction, sender_type, body, language, external_message_id, correlation_id, created_at)
      values (${input.orgId}, ${conversationId}, 'INBOUND', 'CUSTOMER', ${text}, ${/[؀-ۿ]/.test(text) ? "ar" : "en"},
              ${input.externalId ?? null}, ${correlationId}::uuid, ${input.receivedAt ?? new Date()})
      on conflict do nothing returning id`;
    if (!msg) {
      steps.push({ step: "dedupe", status: "duplicate" });
      return { duplicate: true as const, contactId, conversationId };
    }
    await tx`update conversations set last_inbound_at = now(), last_message_at = now(), last_message_preview = ${text.slice(0, 140)},
             unread_count = unread_count + 1, status = case when status = 'WAITING_FOR_CUSTOMER' then 'OPEN' else status end
             where id = ${conversationId}`;
    await tx`update contacts set last_inbound_at = now() where id = ${contactId}`;

    // Lead capture / update.
    const [lead] = await tx<{ id: string; stage: string }[]>`
      select id, stage from leads where organization_id = ${input.orgId} and contact_id = ${contactId} and archived_at is null and stage not in ('CONVERTED','LOST')
      order by created_at desc limit 1`;
    let leadId = lead?.id;
    if (!leadId) {
      leadId = (await createLead(tx, input.orgId, { contactId, source: CHANNEL_SOURCE[input.channel], utm: input.utm, communicationPreference: input.channel }, { userId: null, source: "AUTOMATION" }, correlationId)).id;
      steps.push({ step: "create_lead", status: "ok" });
    } else {
      await tx`update leads set last_interaction_at = now() where id = ${leadId}`;
      steps.push({ step: "update_lead", status: "ok" });
    }
    await tx`update conversations set lead_id = coalesce(lead_id, ${leadId}) where id = ${conversationId}`;
    const [c] = await tx<{ phone_e164: string | null; email: string | null }[]>`select phone_e164, email from contacts where id = ${contactId}`;
    const [inbound] = await tx<{ n: number }[]>`select count(*)::int as n from messages where conversation_id = ${conversationId} and direction = 'INBOUND'`;
    const rules: Parameters<typeof applyScoringRules>[3] = [];
    if (c?.phone_e164 || c?.email) rules.push("CONTACT_INFO_PROVIDED");
    if ((inbound?.n ?? 0) >= 3) rules.push("REPEAT_ENGAGEMENT");
    // A reply stops the follow-up sequence and counts as a follow-up response.
    const stopped = await tx`update follow_up_tasks set status = 'CANCELLED', skip_reason = 'Customer replied', updated_at = now()
      where organization_id = ${input.orgId} and contact_id = ${contactId} and kind = 'LEAD_FOLLOW_UP' and status in ('SCHEDULED','PENDING_APPROVAL') returning id`;
    const [recentFollowUp] = await tx`select 1 from follow_up_tasks where contact_id = ${contactId} and status = 'SENT' and completed_at > now() - interval '7 days' limit 1`;
    if (recentFollowUp) rules.push("FOLLOW_UP_RESPONSE");
    if (rules.length) await applyScoringRules(tx, input.orgId, leadId, rules);
    if (stopped.length) steps.push({ step: "stop_follow_ups", status: "ok", detail: `${stopped.length} cancelled` });

    // Opt-out keyword: deterministic, before any AI.
    if (isOptOutMessage(text)) {
      await recordOptOut(tx, input.orgId, contactId, input.channel, `${input.channel.toLowerCase()}_keyword`, null, correlationId);
      steps.push({ step: "opt_out", status: "ok" });
    }

    // AI ownership lock.
    const [conv] = await tx<{ owner_type: string }[]>`select owner_type from conversations where id = ${conversationId} for update`;
    if (conv?.owner_type === "HUMAN") {
      steps.push({ step: "ai_routing", status: "skipped", detail: "Human owns conversation" });
      await tx`insert into notifications (organization_id, recipient_user_id, recipient_roles, category, title, body, link_path)
               select ${input.orgId}, assigned_to, ${["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT"]}, 'NEW_CONVERSATION', 'Customer replied in a handed-over conversation', '', ${`/inbox/${conversationId}`}
               from conversations where id = ${conversationId}`;
      return { duplicate: false as const, contactId, conversationId, messageId: msg.id, leadId, agent: null, humanOwned: true };
    }

    let agent: AgentTurnResult | null = null;
    try {
      agent = await runAgentTurn(tx, { orgId: input.orgId, conversationId, contactId, channel: input.channel, message: text, correlationId });
      steps.push({ step: "ai_agent", status: agent.outcome.toLowerCase(), detail: `${agent.provider}:${agent.decision.intent}` });
    } catch (err) {
      steps.push({ step: "ai_agent", status: "error", detail: errorCode(err) });
      log.error("pipeline.agent_failed", { orgId: input.orgId, code: errorCode(err) });
    }

    if (agent) {
      const d = agent.decision;
      if (d.requires_human && d.handover_reason) {
        await requestHandover(tx, input.orgId, conversationId, d.handover_reason, `${d.intent.replaceAll("_", " ")} via ${input.channel.toLowerCase()} — AI gave no clinical advice.`, d.intent === "human_support" ? "CUSTOMER" : "AI", correlationId);
        steps.push({ step: "handover", status: "ok", detail: d.handover_reason });
      }
      if (d.lead_stage_suggestion) await changeLeadStage(tx, input.orgId, leadId, d.lead_stage_suggestion, { userId: null, source: "AI" }, { onlyForward: true, correlationId });
      const intentRules = rulesForIntent(d.intent);
      if (intentRules.length) await applyScoringRules(tx, input.orgId, leadId, intentRules);
    }
    return { duplicate: false as const, contactId, conversationId, messageId: msg.id, leadId, agent, humanOwned: false };
  });

  if (stage1.duplicate) {
    return { duplicate: true, conversationId: stage1.conversationId, contactId: stage1.contactId, messageId: null, agent: null, reply: null, humanOwned: false };
  }

  let reply: OutboundResult | null = null;
  if (stage1.agent && !stage1.humanOwned) {
    reply = await sendOutbound({
      orgId: input.orgId, contactId: stage1.contactId, channel: input.channel, kind: "REPLY", senderType: "AI", body: stage1.agent.decision.reply,
      conversationId: stage1.conversationId, idempotencyKey: `ai-reply:${stage1.messageId}`, correlationId, aiInteractionId: stage1.agent.interactionId,
      simulateFailure: input.simulateSendFailure, bypassOwnershipLock: stage1.agent.decision.requires_human,
    });
    steps.push({ step: "send_reply", status: reply.status.toLowerCase(), detail: reply.status === "BLOCKED" ? reply.reason : reply.status === "FAILED" ? reply.errorCode : undefined });
  }

  await recordExecution({
    orgId: input.orgId, workflowKey: "wf01_incoming_whatsapp", executor: "BUILT_IN", status: steps.some((s) => s.status === "error") ? "FAILED" : "SUCCEEDED",
    correlationId, startedAt: started, steps, input: { channel: input.channel, conversationId: stage1.conversationId }, output: { intent: stage1.agent?.decision.intent ?? null, outcome: stage1.agent?.outcome ?? "HUMAN_OWNED" },
  });

  return {
    duplicate: false, conversationId: stage1.conversationId, contactId: stage1.contactId, messageId: stage1.messageId,
    agent: stage1.agent ? { decision: stage1.agent.decision, outcome: stage1.agent.outcome, executed: stage1.agent.executed, provider: stage1.agent.provider } : null,
    reply, humanOwned: stage1.humanOwned,
  };
}
