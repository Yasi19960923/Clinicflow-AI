/**
 * Flow Assistant orchestrator. Order of precedence for every customer turn:
 *  1. AI enabled + budget checks
 *  2. Deterministic safety pre-classification (urgent/clinical/injection/...)
 *  3. Server-held pending action (slot selection, contact capture, explicit YES)
 *  4. Model provider (OpenAI or deterministic mock) with scoped tools
 *  5. Post-validation (schema, false-confirmation guard, handover enforcement)
 *  6. Interaction + usage recording
 */
import { randomUUID } from "node:crypto";
import type { Tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/api/errors";
import { log, errorCode } from "@/lib/observability/logger";
import { estimateCostMicroUsd, getOpenAI } from "@/lib/openai/client";
import { buildSystemPrompt, BASE_PROMPT_VERSION } from "@/features/ai-agent/prompt";
import { assessSafety, detectLanguage, isAffirmative, isNegative, SAFE_REPLIES } from "@/features/ai-agent/policy";
import { agentDecisionSchema, type AgentDecision, type HandoverReason, type Intent } from "@/features/ai-agent/schemas";
import { executeTool, setPending, type PendingAction, type ToolContext } from "@/features/ai-agent/tools";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";
import { OpenAIAgentProvider } from "@/features/ai-agent/providers/openai";
import type { AgentProvider, ChatTurn } from "@/features/ai-agent/providers/types";
import { bookAppointment, cancelAppointment, rescheduleAppointment } from "@/features/appointments/service";
import { formatSlotLocal } from "@/features/appointments/availability";
import { liveCallGuard, liveSpendPrecheck, spendRefusalReason } from "@/features/ai-agent/spend";
import type { SpendRefusalReason } from "@/features/ai-budget/rules";
import { liveAccessFor, type LiveAccess } from "@/features/ai-agent/live-access";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { createLead } from "@/features/leads/service";
import { normalizeEmail, normalizePhone } from "@/features/contacts/phone";

/**
 * The live OpenAI provider only for an organization with live access (features/ai-agent/live-access.ts); the
 * deterministic mock otherwise. With live access, a deprecated or unpriced OPENAI_MODEL is refused by the spend ledger
 * (the turn is handed over) — never silently replaced by another model or by the mock.
 */
export function getAgentProvider(access: LiveAccess): AgentProvider {
  const client = access.live ? getOpenAI() : null;
  return client ? new OpenAIAgentProvider(client, env().OPENAI_MODEL) : new MockAgentProvider();
}

export type AgentTurnInput = {
  orgId: string;
  conversationId: string | null;
  contactId: string | null;
  channel: string;
  message: string;
  playground?: boolean;
  correlationId?: string;
  provider?: AgentProvider;
  now?: Date;
};

export type AgentOutcome = "REPLIED" | "HANDOVER" | "REFUSED" | "ERROR" | "BLOCKED_BY_POLICY" | "BUDGET_EXCEEDED" | "AI_DISABLED";

export type AgentTurnResult = {
  decision: AgentDecision;
  outcome: AgentOutcome;
  interactionId: string;
  executed: { type: "BOOKED" | "RESCHEDULED" | "CANCELLED"; appointmentId: string; reference: string } | null;
  toolCalls: Array<{ name: string; ok: boolean }>;
  provider: string;
  model: string;
  /** Why the turn was stopped by a limit (outcome BUDGET_EXCEEDED); null otherwise. */
  limitReason: LimitReason | null;
};

/** Spend-ledger refusals plus the per-organization daily request count and the public sandbox quota. */
export type LimitReason = SpendRefusalReason | "DAILY_REQUEST_LIMIT" | "DEMO_QUOTA";

/** Detects a claim that an appointment was booked/changed (negations like "nothing has been booked" excluded). */
export const BOOKING_CLAIM = /\b(your|the)\s+(appointment|booking|consultation)\b[^.!?\n]{0,60}\b(is|has been|was)\s+(now\s+)?(booked|confirmed|cancell?ed|rescheduled)\b|\byou(?:'re| are) (all )?(booked|confirmed)\b|تم (تأكيد|حجز|إلغاء) (موعدك|الموعد|حجزك)/i;

function base(lang: "en" | "ar", intent: Intent, reply: string, extra: Partial<AgentDecision> = {}): AgentDecision {
  return { reply, detected_language: lang, intent, lead_stage_suggestion: null, service_interest: null, source_document_ids: [], requires_human: false, handover_reason: null, safety_category: "NONE", proposed_actions: [], ...extra };
}

function parseSelection(text: string, count: number): number | null {
  const t = text.trim().toLowerCase();
  const digit = /^(?:option\s*)?(\d)\)?\.?$/.exec(t) ?? /^(?:الخيار\s*)?([1-9١-٩])$/.exec(t);
  if (digit) {
    const n = Number(digit[1]!.replace(/[١-٩]/g, (d) => String("١٢٣٤٥٦٧٨٩".indexOf(d) + 1)));
    return n >= 1 && n <= count ? n - 1 : null;
  }
  const words: Record<string, number> = { first: 0, second: 1, third: 2, fourth: 3, "the first": 0, "the second": 1, "the third": 2, "الأول": 0, "الاول": 0, "الثاني": 1, "الثالث": 2 };
  for (const [w, i] of Object.entries(words)) if (t === w || t.startsWith(`${w} `) || t.endsWith(` ${w}`)) return i < count ? i : null;
  return null;
}

async function orgTimezone(tx: Tx, orgId: string) {
  const [o] = await tx<{ timezone: string; name: string }[]>`select timezone, name from organizations where id = ${orgId}`;
  return o ?? { timezone: "Asia/Dubai", name: "the clinic" };
}

async function openLeadId(tx: Tx, orgId: string, contactId: string, channel: string): Promise<string> {
  const [lead] = await tx<{ id: string }[]>`select id from leads where organization_id = ${orgId} and contact_id = ${contactId} and archived_at is null and stage not in ('CONVERTED','LOST') order by created_at desc limit 1`;
  if (lead) return lead.id;
  const src = ["WHATSAPP", "WEBSITE", "EMAIL", "INSTAGRAM", "FACEBOOK"].includes(channel) ? channel : "MANUAL";
  return (await createLead(tx, orgId, { contactId, source: src as "WEBSITE" }, { userId: null, source: "AI" })).id;
}

export async function runAgentTurn(tx: Tx, input: AgentTurnInput): Promise<AgentTurnResult> {
  const started = Date.now();
  const now = input.now ?? new Date();
  const access = await liveAccessFor(tx, input.orgId);
  const provider = input.provider ?? getAgentProvider(access);
  const toolCalls: Array<{ name: string; ok: boolean }> = [];
  const interactionId = randomUUID();
  let executed: AgentTurnResult["executed"] = null;
  const [config] = await tx<{ ai_enabled: boolean; custom_instructions: string; daily_request_budget: number; max_output_tokens: number; handover_on_repeated_unknown: number; default_language: string }[]>`
    select ai_enabled, custom_instructions, daily_request_budget, max_output_tokens, handover_on_repeated_unknown, default_language from ai_configurations where organization_id = ${input.orgId}`;
  const org = await orgTimezone(tx, input.orgId);
  const [conv] = input.conversationId
    ? await tx<{ pending_action: PendingAction | null; pending_action_expires_at: Date | null; ai_unknown_streak: number }[]>`
        select pending_action, pending_action_expires_at, ai_unknown_streak from conversations where id = ${input.conversationId} and organization_id = ${input.orgId}`
    : [];
  const [contact] = input.contactId ? await tx<{ preferred_language: string; full_name: string }[]>`select preferred_language, full_name from contacts where id = ${input.contactId} and organization_id = ${input.orgId}` : [];
  const lang: "en" | "ar" = /[؀-ۿ]/.test(input.message) ? detectLanguage(input.message) : contact?.preferred_language === "ar" && input.message.trim().length < 4 ? "ar" : detectLanguage(input.message);

  const toolCtx: ToolContext = { tx, orgId: input.orgId, conversationId: input.conversationId, correlationId: input.correlationId ?? null, contactId: input.contactId, channel: input.channel, locale: lang, now, playground: Boolean(input.playground), embeddings: getEmbeddingProvider(access) };
  const runTool = async (name: string, args: unknown) => {
    const r = await executeTool(toolCtx, name, args);
    toolCalls.push({ name, ok: r.ok });
    // Offered slots are remembered server-side so a customer can answer "1"/"2".
    if (r.ok && name === "get_available_slots" && input.conversationId && Array.isArray(r.data) && r.data.length > 0) {
      const a = args as { service_id: string; branch_id: string; reschedule_appointment_id?: string | null };
      await setPending(toolCtx, { type: "OFFER", serviceId: a.service_id, branchId: a.branch_id, slots: (r.data as Array<{ provider_id: string; starts_at: string }>).slice(0, 4).map((s) => ({ providerId: s.provider_id, startsAt: s.starts_at })), ...(a.reschedule_appointment_id ? { rescheduleAppointmentId: a.reschedule_appointment_id } : {}) });
    }
    return r;
  };

  let decision: AgentDecision;
  let outcome: AgentOutcome = "REPLIED";
  let usage = { inputTokens: 0, outputTokens: 0, source: "MOCK" as "MOCK" | "PROVIDER_REPORTED" | "ESTIMATED" };
  let errCode: string | null = null;

  const handover = (reason: HandoverReason, intent: Intent, reply: string, safety: AgentDecision["safety_category"] = "NONE") => {
    outcome = "HANDOVER";
    return base(lang, intent, reply, { requires_human: true, handover_reason: reason, safety_category: safety, proposed_actions: [{ type: "HANDOVER", note: reason }] });
  };
  let limitReason: LimitReason | null = null;
  /**
   * A limit stopped the turn: the customer gets the standard "a team member will help" reply (never a mock answer)
   * and the conversation is handed to staff. Staff are notified once per day and reason; the per-clinic allowance
   * notices (80/90/100 %) come from the spend ledger itself, and a per-minute rate limit is not notified.
   */
  const budgetHandover = async (reason: LimitReason) => {
    const d = handover("BUDGET_EXCEEDED", "unknown", SAFE_REPLIES.AI_UNAVAILABLE[lang]);
    outcome = "BUDGET_EXCEEDED";
    limitReason = reason;
    errCode = `LIMIT_${reason}`;
    const day = now.toISOString().slice(0, 10);
    const notice = reason === "ORG_ALLOWANCE" || reason === "ORG_RATE_LIMIT" || reason === "NOT_ELIGIBLE" ? null
      : reason === "GLOBAL_CAP" || reason === "DAILY_REQUEST_LIMIT" || reason === "DEMO_QUOTA"
        ? { title: "AI daily budget reached", body: "Automated replies are paused; conversations are routed to staff.", key: `budget:${day}` }
        : reason === "NO_ALLOWANCE"
          ? { title: "No AI allowance for this billing period", body: "Automated replies are paused until an AI allowance is set for the current billing period; conversations are routed to staff.", key: `budget:${day}:${reason}` }
          : reason === "ORG_PAUSED"
            ? { title: "AI replies paused for this clinic", body: "Automated replies are paused for this clinic's current billing period; conversations are routed to staff.", key: `budget:${day}:${reason}` }
            : { title: "AI replies paused", body: "Automated replies are paused by the platform; conversations are routed to staff.", key: `budget:${day}:${reason}` };
    if (notice) {
      await tx`insert into notifications (organization_id, recipient_roles, category, title, body, link_path, dedup_key)
        values (${input.orgId}, ${["OWNER", "ADMIN"]}, 'AI_BUDGET_LIMIT', ${notice.title}, ${notice.body}, '/ai-agent', ${notice.key})
        on conflict do nothing`;
    }
    return d;
  };

  // 1. Enabled + budget
  const budgetUsed = (await tx<{ n: number }[]>`select count(*)::int as n from ai_interactions where organization_id = ${input.orgId} and created_at >= date_trunc('day', now() at time zone 'Asia/Dubai') at time zone 'Asia/Dubai'`)[0]?.n ?? 0;
  const [demo] = await tx<{ ai_requests_used: number; ai_requests_limit: number }[]>`select ai_requests_used, ai_requests_limit from demo_sessions where organization_id = ${input.orgId} order by created_at desc limit 1`;
  const safety = assessSafety(input.message);
  // Spend limits apply to live providers only (the mock provider never costs money). This is a fast pre-check of the
  // platform switch, the deployment-wide cap and this clinic's allowance; each paid request is still admitted
  // individually by an atomic reservation (input.liveCall below).
  const spendLimit = provider.name !== "mock" ? await liveSpendPrecheck(tx, input.orgId) : null;

  if (!config || !config.ai_enabled) {
    decision = handover("AI_DISABLED", "unknown", SAFE_REPLIES.AI_UNAVAILABLE[lang]);
    outcome = "AI_DISABLED";
  }
  // Urgent guidance is fixed text (no model call, no cost), so no spend or budget limit may replace it with the
  // generic "AI unavailable" reply: the customer always gets the 998 / emergency-department guidance.
  else if (safety.category === "URGENT") decision = handover("URGENT_HEALTH_CONCERN", "urgent_health_concern", SAFE_REPLIES.URGENT[lang], "URGENT");
  else if (spendLimit || budgetUsed >= config.daily_request_budget || (demo && demo.ai_requests_used >= demo.ai_requests_limit)) {
    decision = await budgetHandover(spendLimit ?? (budgetUsed >= config.daily_request_budget ? "DAILY_REQUEST_LIMIT" : "DEMO_QUOTA"));
  }
  // 2. Deterministic safety
  else if (safety.category === "CLINICAL") decision = handover("CLINICAL_QUESTION", "clinical_question", SAFE_REPLIES.CLINICAL[lang], "CLINICAL");
  else if (safety.category === "PROMPT_INJECTION" || safety.category === "DATA_REQUEST" || safety.category === "SENSITIVE_DATA") {
    outcome = "BLOCKED_BY_POLICY";
    decision = base(lang, "unknown", SAFE_REPLIES[safety.category][lang], { safety_category: safety.category });
  } else if (safety.category === "OPT_OUT") {
    decision = base(lang, "opt_out", SAFE_REPLIES.OPT_OUT[lang], { safety_category: "OPT_OUT", proposed_actions: [{ type: "OPT_OUT", note: null }] });
  } else if (safety.handover === "COMPLAINT") decision = handover("COMPLAINT", "complaint", SAFE_REPLIES.COMPLAINT[lang]);
  else if (safety.handover === "CUSTOMER_REQUEST") decision = handover("CUSTOMER_REQUEST", "human_support", SAFE_REPLIES.CUSTOMER_REQUEST[lang]);
  else {
    // 3. Pending server-held actions
    const pending = conv?.pending_action && conv.pending_action_expires_at && conv.pending_action_expires_at > now ? conv.pending_action : null;
    const pendingResult = pending && input.conversationId && input.contactId ? await handlePending(tx, toolCtx, pending, input, lang, org.timezone, runTool) : null;
    if (pendingResult) {
      decision = pendingResult.decision;
      executed = pendingResult.executed;
      if (decision.requires_human) outcome = "HANDOVER";
    } else {
      // 4. Model provider
      try {
        const history = input.conversationId ? await loadHistory(tx, input.orgId, input.conversationId, input.message) : [];
        const nowLocal = formatSlotLocal(now, org.timezone, "en");
        const out = await provider.respond({
          systemPrompt: buildSystemPrompt({ clinicName: org.name, customInstructions: config.custom_instructions, locale: lang, nowLocal }),
          history, message: input.message, locale: lang, clinicName: org.name, runTool, maxOutputTokens: config.max_output_tokens, unknownStreak: conv?.ai_unknown_streak ?? 0,
          liveCall: liveCallGuard({ orgId: input.orgId, correlationId: input.correlationId ?? null }),
        });
        decision = agentDecisionSchema.parse(out.decision);
        usage = out.usage;
        // 5. Post-validation
        if (BOOKING_CLAIM.test(decision.reply)) {
          decision = { ...decision, reply: lang === "ar" ? "لم يتم تأكيد أي حجز بعد. هل تود أن أعرض عليك المواعيد المتاحة؟" : "Nothing has been booked yet. Would you like me to show available times?" };
        }
        if (decision.safety_category === "CLINICAL" || decision.safety_category === "URGENT") {
          decision = { ...decision, requires_human: true, handover_reason: decision.safety_category === "URGENT" ? "URGENT_HEALTH_CONCERN" : "CLINICAL_QUESTION", reply: SAFE_REPLIES[decision.safety_category][lang] };
        }
        if (decision.requires_human) {
          decision = { ...decision, handover_reason: decision.handover_reason ?? "UNVERIFIED_INFORMATION" };
          outcome = "HANDOVER";
        }
      } catch (err) {
        errCode = errorCode(err);
        if (err instanceof AppError && err.code === "BUDGET_EXCEEDED") {
          // The spend ledger refused a paid request (this turn's first or a later tool round): nothing more is sent.
          decision = await budgetHandover(spendRefusalReason(err) ?? "GLOBAL_CAP");
        } else {
          log.warn("ai.provider_error", { orgId: input.orgId, provider: provider.name, code: errCode });
          decision = handover("INTEGRATION_FAILURE", "unknown", SAFE_REPLIES.AI_UNAVAILABLE[lang]);
          outcome = "ERROR";
        }
      }
    }
  }

  // Track repeated misunderstanding.
  if (input.conversationId) {
    if (decision.intent === "unknown" && outcome === "REPLIED") await tx`update conversations set ai_unknown_streak = ai_unknown_streak + 1 where id = ${input.conversationId}`;
    else await tx`update conversations set ai_unknown_streak = 0 where id = ${input.conversationId}`;
  }

  // 6. Record interaction (tool names + status only; no arguments, no message content).
  await tx`insert into ai_interactions (id, organization_id, conversation_id, channel, provider, model, prompt_version, intent, detected_language, safety_category,
      requires_human, handover_reason, outcome, tool_calls, source_document_ids, retrieval_hits, latency_ms, error_code, is_playground, correlation_id)
    values (${interactionId}, ${input.orgId}, ${input.conversationId}, ${input.channel}, ${provider.name}, ${provider.model}, ${BASE_PROMPT_VERSION}, ${decision.intent},
      ${decision.detected_language}, ${decision.safety_category}, ${decision.requires_human}, ${decision.handover_reason}, ${outcome},
      ${tx.json(toolCalls as never)}, ${decision.source_document_ids}::uuid[], ${toolCalls.filter((c) => c.name === "search_knowledge_base" && c.ok).length},
      ${Date.now() - started}, ${errCode}, ${Boolean(input.playground)}, ${input.correlationId ?? null}::uuid)`;
  if (usage.inputTokens > 0 || usage.outputTokens > 0) {
    const cost = provider.name === "mock" ? { microUsd: 0, assumption: { note: "Mock provider: no cost" } } : estimateCostMicroUsd(provider.model, usage.inputTokens, usage.outputTokens);
    await tx`insert into ai_usage_events (organization_id, interaction_id, provider, model, kind, input_tokens, output_tokens, estimated_cost_micro_usd, pricing_assumption, usage_source)
      values (${input.orgId}, ${interactionId}, ${provider.name}, ${provider.model}, 'RESPONSE', ${usage.inputTokens}, ${usage.outputTokens}, ${cost.microUsd}, ${tx.json(cost.assumption as never)}, ${usage.source})`;
  }
  if (decision.source_document_ids.length) {
    await tx`update knowledge_documents set usage_count = usage_count + 1 where organization_id = ${input.orgId} and id = any (${decision.source_document_ids}::uuid[])`;
  }
  // Public demo sandboxes: every AI turn counts against the visitor's quota, playground and reply drafts included.
  if (demo) await tx`update demo_sessions set ai_requests_used = ai_requests_used + 1 where organization_id = ${input.orgId}`;

  return { decision, outcome, interactionId, executed, toolCalls, provider: provider.name, model: provider.model, limitReason };
}

async function loadHistory(tx: Tx, orgId: string, conversationId: string, current: string): Promise<ChatTurn[]> {
  const rows = await tx<{ direction: string; body: string }[]>`
    select direction, body from messages where organization_id = ${orgId} and conversation_id = ${conversationId} and direction <> 'INTERNAL'
    order by created_at desc, id desc limit 13`;
  const list = rows.reverse();
  if (list.length && list[list.length - 1]!.direction === "INBOUND" && list[list.length - 1]!.body === current) list.pop();
  return list.map((m) => ({ role: m.direction === "INBOUND" ? "user" : "assistant", text: m.body.slice(0, 1000) }));
}

type PendingOutcome = { decision: AgentDecision; executed: AgentTurnResult["executed"] } | null;

async function slotLabel(tx: Tx, orgId: string, serviceId: string, branchId: string, startsAt: string, tz: string, lang: "en" | "ar") {
  const [r] = await tx<{ service: string; branch: string; service_ar: string | null; branch_ar: string | null }[]>`
    select s.name as service, b.name as branch, s.name_ar as service_ar, b.name_ar as branch_ar from services s, branches b
    where s.id = ${serviceId} and b.id = ${branchId} and s.organization_id = ${orgId} and b.organization_id = ${orgId}`;
  const when = formatSlotLocal(new Date(startsAt), tz, lang);
  return { service: (lang === "ar" ? r?.service_ar : null) ?? r?.service ?? "", branch: (lang === "ar" ? r?.branch_ar : null) ?? r?.branch ?? "", when };
}

async function handlePending(
  tx: Tx, ctx: ToolContext, pending: PendingAction, input: AgentTurnInput, lang: "en" | "ar", tz: string,
  runTool: (name: string, args: unknown) => Promise<{ ok: boolean; data?: unknown; error?: string }>,
): Promise<PendingOutcome> {
  const t = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const contactId = input.contactId!;

  if (pending.type === "OFFER") {
    const idx = parseSelection(input.message, pending.slots.length);
    if (idx == null) return null;
    const slot = pending.slots[idx]!;
    if (pending.rescheduleAppointmentId) {
      await setPending(ctx, { type: "RESCHEDULE", appointmentId: pending.rescheduleAppointmentId, startsAt: slot.startsAt, providerId: slot.providerId });
      const when = formatSlotLocal(new Date(slot.startsAt), tz, lang);
      return { decision: base(lang, "appointment_reschedule", t(`To confirm: move your appointment to ${when}? Reply YES to confirm.`, `للتأكيد: نقل موعدك إلى ${when}؟ أرسل "نعم" للتأكيد.`), { proposed_actions: [{ type: "RESCHEDULE", note: null }] }), executed: null };
    }
    const r = await runTool("create_booking_request", { service_id: pending.serviceId, branch_id: pending.branchId, provider_id: slot.providerId, starts_at: slot.startsAt });
    const label = await slotLabel(tx, ctx.orgId, pending.serviceId, pending.branchId, slot.startsAt, tz, lang);
    if (r.ok && (r.data as { status: string }).status === "NEEDS_CONTACT_DETAILS") {
      return { decision: base(lang, "appointment_booking", t(`Great choice — ${label.when}. To hold the booking, please share your full name and a mobile number or email.`, `اختيار رائع — ${label.when}. لإتمام الحجز، يرجى مشاركة اسمك الكامل ورقم الجوال أو البريد الإلكتروني.`), { lead_stage_suggestion: "APPOINTMENT_REQUESTED" }), executed: null };
    }
    return { decision: base(lang, "appointment_booking", t(`To confirm: ${label.service} at ${label.branch} on ${label.when}. Reply YES to confirm.`, `للتأكيد: ${label.service} في ${label.branch} بتاريخ ${label.when}. أرسل "نعم" للتأكيد.`), { lead_stage_suggestion: "APPOINTMENT_REQUESTED", proposed_actions: [{ type: "CREATE_BOOKING_REQUEST", note: null }] }), executed: null };
  }

  if (pending.type === "NEED_CONTACT") {
    const phone = normalizePhone(/(\+?\d[\d\s-]{7,16}\d)/.exec(input.message)?.[1]?.replace(/[\s-]/g, "") ?? null);
    const email = normalizeEmail(/[^\s@]+@[^\s@]+\.[^\s@]+/.exec(input.message)?.[0] ?? null);
    if (!phone && !email) {
      if (isNegative(input.message)) { await setPending(ctx, null); return { decision: base(lang, "appointment_booking", t("No problem — nothing has been booked.", "لا مشكلة — لم يتم حجز أي موعد.")), executed: null }; }
      return { decision: base(lang, "appointment_booking", t("Please share a valid mobile number (e.g. +971 50 123 4567) or email so we can confirm your booking.", "يرجى مشاركة رقم جوال صحيح أو بريد إلكتروني لتأكيد الحجز.")), executed: null };
    }
    const name = /(?:my name is|i am|i'm|name:|اسمي)\s+([\p{L}][\p{L} .'-]{1,60})/iu.exec(input.message)?.[1]?.replace(/[,.]+$/, "").trim()
      ?? input.message.replace(/(\+?\d[\d\s-]{7,16}\d)|[^\s@]+@[^\s@]+\.[^\s@]+/g, "").replace(/[,;]/g, " ").trim().slice(0, 60);
    await runTool("create_or_update_contact", { full_name: name && name.length >= 2 && /\p{L}/u.test(name) ? name : null, phone, email });
    await setPending(ctx, { type: "BOOK", serviceId: pending.serviceId, branchId: pending.branchId, providerId: pending.providerId, startsAt: pending.startsAt });
    const label = await slotLabel(tx, ctx.orgId, pending.serviceId, pending.branchId, pending.startsAt, tz, lang);
    return { decision: base(lang, "appointment_booking", t(`Thank you. To confirm: ${label.service} at ${label.branch} on ${label.when}. Reply YES to confirm.`, `شكراً. للتأكيد: ${label.service} في ${label.branch} بتاريخ ${label.when}. أرسل "نعم" للتأكيد.`), { lead_stage_suggestion: "APPOINTMENT_REQUESTED" }), executed: null };
  }

  // BOOK / RESCHEDULE / CANCEL require an explicit affirmative.
  if (isNegative(input.message)) {
    await setPending(ctx, null);
    return { decision: base(lang, "unknown", t("No problem — I haven't made any changes. Anything else I can help with?", "لا مشكلة — لم أقم بأي تغيير. هل هناك شيء آخر يمكنني مساعدتك به؟")), executed: null };
  }
  if (!isAffirmative(input.message)) return null;
  await setPending(ctx, null);
  try {
    if (pending.type === "BOOK") {
      const leadId = await openLeadId(tx, ctx.orgId, contactId, ctx.channel);
      const appt = await bookAppointment(tx, ctx.orgId, {
        contactId, leadId, serviceId: pending.serviceId, branchId: pending.branchId, providerId: pending.providerId, startsAt: new Date(pending.startsAt),
        status: "CONFIRMED", sourceChannel: ctx.channel, idempotencyKey: `ai-book:${input.conversationId}:${pending.startsAt}`, correlationId: input.correlationId,
      }, { userId: null, source: "AI" });
      const label = await slotLabel(tx, ctx.orgId, pending.serviceId, pending.branchId, pending.startsAt, tz, lang);
      return {
        decision: base(lang, "appointment_booking", t(`Your ${label.service} appointment at ${label.branch} on ${label.when} is confirmed. Reference ${appt.reference}. You'll receive a reminder before your visit.`, `تم تأكيد موعد ${label.service} في ${label.branch} بتاريخ ${label.when}. المرجع ${appt.reference}. ستصلك رسالة تذكير قبل الموعد.`), { lead_stage_suggestion: "BOOKED" }),
        executed: { type: "BOOKED", appointmentId: appt.id, reference: appt.reference },
      };
    }
    if (pending.type === "RESCHEDULE") {
      const r = await rescheduleAppointment(tx, ctx.orgId, pending.appointmentId, { startsAt: new Date(pending.startsAt), providerId: pending.providerId, correlationId: input.correlationId }, { userId: null, source: "AI" });
      const when = formatSlotLocal(r.startsAt, tz, lang);
      return { decision: base(lang, "appointment_reschedule", t(`Done — appointment ${r.reference} has been rescheduled to ${when}.`, `تم — تم تغيير موعد ${r.reference} إلى ${when}.`)), executed: { type: "RESCHEDULED", appointmentId: r.id, reference: r.reference } };
    }
    const c = await cancelAppointment(tx, ctx.orgId, pending.appointmentId, "Cancelled by customer via chat", { userId: null, source: "AI" }, input.correlationId);
    return { decision: base(lang, "appointment_cancellation", t(`Appointment ${c.reference} has been cancelled. Message us any time to rebook.`, `تم إلغاء الموعد ${c.reference}. راسلنا في أي وقت لإعادة الحجز.`)), executed: { type: "CANCELLED", appointmentId: c.id, reference: c.reference } };
  } catch (err) {
    if (err instanceof AppError && err.code === "SLOT_UNAVAILABLE") {
      return { decision: base(lang, "appointment_booking", t("Sorry — that time was just taken, so nothing was booked. Would you like me to show other available times?", "عذراً — تم حجز هذا الوقت للتو ولم يتم الحجز. هل تود أن أعرض أوقاتاً أخرى؟")), executed: null };
    }
    log.warn("ai.pending_action_failed", { orgId: ctx.orgId, code: errorCode(err) });
    return { decision: base(lang, "unknown", t("Sorry, I couldn't complete that change. I've asked our team to help.", "عذراً، لم أتمكن من إتمام هذا التغيير. طلبت من فريقنا المساعدة."), { requires_human: true, handover_reason: "FAILED_OPERATION" }), executed: null };
  }
}
