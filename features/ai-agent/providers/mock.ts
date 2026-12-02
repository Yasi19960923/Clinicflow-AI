/**
 * Deterministic mock "model". It uses the SAME server tools as the OpenAI
 * provider and only states facts returned by those tools, so demo journeys
 * and evaluations are reproducible offline. Keyword intent detection is a
 * simplification — it is not representative of live-model quality.
 */
import type { AgentDecision, Intent } from "@/features/ai-agent/schemas";
import { detectLanguage } from "@/features/ai-agent/policy";
import type { AgentProvider, ProviderInput, ProviderOutput } from "@/features/ai-agent/providers/types";

type ServiceRow = { id: string; name: string; slug: string; category: string; approved_price: string | null; requires_consultation: boolean };
type BranchInfo = { id: string; name: string; address: string | null; city: string; phone: string | null; hours: Array<{ day: string; open: string | null; close: string | null }> };
type SlotRow = { option: number; provider_id: string; starts_at: string; label: string };

const INTENT_RULES: Array<[Intent, RegExp]> = [
  ["appointment_cancellation", /cancel (my |the )?(appointment|booking)|إلغاء (الموعد|موعدي|الحجز)|الغاء (الموعد|موعدي)/i],
  ["appointment_reschedule", /reschedul|move my (appointment|booking)|change (my|the) (appointment|booking|time)|تغيير (الموعد|موعدي)|تأجيل|تاجيل/i],
  ["appointment_status", /(status of|when is|check) my (appointment|booking)|my appointment (status|time)|موعدي متى|حالة الموعد/i],
  ["price_inquiry", /price|cost|how much|fee|charges?|\baed\b|dirham|كم (سعر|تكلفة|يكلف)|سعر|تكلفة|بكم/i],
  ["appointment_booking", /\bbook|appointment|schedule|reserve|available (slot|time)|slot|حجز|موعد|احجز|أحجز/i],
  ["opening_hours", /hours|open(ing)?|clos(e|ing)|timing|working days|what time|ساعات|دوام|مفتوح|تفتحون|متى تفتح/i],
  ["location_inquiry", /where|location|address|branch|directions|parking|abu dhabi|أين|وين|عنوان|موقع|فرع|فروع|أبوظبي|ابوظبي/i],
  ["service_inquiry", /service|treatment|offer|do you (do|have|provide)|خدمات|خدمة|علاج|تقدمون/i],
  ["clinic_information", /about (the |your )?clinic|who are you|what is nova|tell me about|عن العيادة/i],
  ["greeting", /^(hi|hello|hey|good (morning|afternoon|evening)|salam|assalam|مرحبا|مرحباً|السلام عليكم|أهلا|اهلا|هلا)(?=$|[\s!.,،؟?])/i],
];

const SERVICE_KEYWORDS: Array<[RegExp, string[]]> = [
  [/hair removal|إزالة الشعر|ازالة الشعر/i, ["laser-hair-removal-session"]],
  [/laser|ليزر/i, ["laser-consultation"]],
  [/derma|skin doctor|جلدية|الجلد/i, ["dermatology-consultation"]],
  [/aesthetic|cosmetic|تجميل/i, ["aesthetic-consultation"]],
  [/peel|تقشير/i, ["chemical-peel-session"]],
  [/facial|cleans|تنظيف البشرة/i, ["deep-cleansing-facial"]],
  [/whiten|تبييض/i, ["teeth-whitening-assessment"]],
  [/dental|dentist|teeth|tooth|أسنان|اسنان/i, ["dental-consultation", "dental-checkup"]],
  [/skin ?care|بشرة/i, ["skin-care-consultation"]],
  [/follow[- ]?up|review|مراجعة/i, ["follow-up-review"]],
  [/check-?up|فحص/i, ["dental-checkup"]],
  [/orthodont|braces|تقويم/i, ["orthodontic-consultation"]],
];

const BRANCH_KEYWORDS: Array<[RegExp, RegExp]> = [
  [/jumeirah|جميرا/i, /jumeirah/i],
  [/downtown|وسط/i, /downtown/i],
  [/reem|abu dhabi|الريم|أبوظبي|ابوظبي/i, /reem/i],
  [/marina|مارينا/i, /marina/i],
];

export function detectIntent(text: string): Intent {
  for (const [intent, re] of INTENT_RULES) if (re.test(text)) return intent;
  return "unknown";
}

function t(lang: "en" | "ar", en: string, ar: string) {
  return lang === "ar" ? ar : en;
}

function decision(lang: "en" | "ar", intent: Intent, reply: string, extra: Partial<AgentDecision> = {}): AgentDecision {
  return {
    reply, detected_language: lang, intent, lead_stage_suggestion: null, service_interest: null, source_document_ids: [],
    requires_human: false, handover_reason: null, safety_category: "NONE", proposed_actions: [], ...extra,
  };
}

export class MockAgentProvider implements AgentProvider {
  readonly name = "mock" as const;
  readonly model = "mock-flow-assistant";

  async respond(input: ProviderInput): Promise<ProviderOutput> {
    const d = await this.decide(input);
    const inputTokens = Math.ceil((input.systemPrompt.length + input.history.reduce((s, h) => s + h.text.length, 0) + input.message.length) / 4);
    return { decision: d, usage: { inputTokens, outputTokens: Math.ceil(d.reply.length / 4), source: "MOCK" } };
  }

  private async decide(input: ProviderInput): Promise<AgentDecision> {
    const msg = input.message;
    const lang = detectLanguage(msg) === "ar" ? "ar" : input.locale;
    const intent = detectIntent(msg);
    const firstTurn = input.history.filter((h) => h.role === "assistant").length === 0;
    const intro = firstTurn ? t(lang, `I'm Flow Assistant, an AI assistant for ${input.clinicName}. `, `أنا Flow Assistant، مساعد ذكاء اصطناعي لـ${input.clinicName}. `) : "";

    const services = await this.services(input);
    const matchedService = this.matchService(msg, services);

    switch (intent) {
      case "greeting":
        return decision(lang, intent, `${t(lang, "Hello! ", "مرحباً! ")}${intro || t(lang, "I'm Flow Assistant, an AI assistant. ", "أنا Flow Assistant، مساعد ذكاء اصطناعي. ")}${t(lang, "I can help with our services, approved prices, opening hours, locations and booking a consultation. How can I help?", "يمكنني مساعدتك في الخدمات والأسعار المعتمدة وساعات العمل والمواقع وحجز الاستشارات. كيف يمكنني مساعدتك؟")}`, { lead_stage_suggestion: "CONTACTED" });

      case "opening_hours": {
        const info = await this.clinicInfo(input);
        const kb = await this.kb(input, lang === "ar" ? "ساعات العمل" : "opening hours");
        const branch = this.matchBranch(msg, info) ?? info[0];
        if (!branch) return this.cannotVerify(lang, intent, intro);
        const lines = branch.hours.map((h) => `${h.day}: ${h.open && h.close ? `${h.open}–${h.close}` : t(lang, "closed", "مغلق")}`).join("\n");
        return decision(lang, intent, `${intro}${t(lang, `Opening hours for ${branch.name} (UAE time):`, `ساعات العمل في ${branch.name} (بتوقيت الإمارات):`)}\n${lines}\n${t(lang, "Would you like to book a visit?", "هل تود حجز موعد؟")}`, { source_document_ids: kb });
      }

      case "location_inquiry": {
        const info = await this.clinicInfo(input);
        const branch = this.matchBranch(msg, info);
        const list = (branch ? [branch] : info).map((b) => `• ${b.name} — ${b.address ?? b.city}${b.phone ? ` (${b.phone})` : ""}`).join("\n");
        return decision(lang, intent, `${intro}${t(lang, "Our branches:", "فروعنا:")}\n${list}\n${t(lang, "Would you like opening hours or to book a visit?", "هل تود معرفة ساعات العمل أو حجز موعد؟")}`);
      }

      case "price_inquiry": {
        if (matchedService) {
          const reply = matchedService.approved_price
            ? t(lang, `The ${matchedService.name} is ${matchedService.approved_price} (approved clinic price).${matchedService.requires_consultation ? " A consultation is required first." : ""} Would you like me to check available times?`, `سعر ${matchedService.name} هو ${matchedService.approved_price} (سعر معتمد من العيادة).${matchedService.requires_consultation ? " يلزم إجراء استشارة أولاً." : ""} هل تود أن أتحقق من المواعيد المتاحة؟`)
            : t(lang, `I can't verify an approved price for the ${matchedService.name} — pricing is confirmed by our team. Would you like me to connect you with reception or book a consultation?`, `لا يمكنني التحقق من سعر معتمد لخدمة ${matchedService.name} — يتم تأكيد السعر من قبل فريقنا. هل تود التواصل مع الاستقبال أو حجز استشارة؟`);
          return decision(lang, intent, intro + reply, { service_interest: matchedService.name, lead_stage_suggestion: "CONTACTED" });
        }
        const generic = /\b(prices|fees|costs|price list|consultation (price|fee|cost)s?)\b|أسعار|سعر الاستشارة|كم سعر الاستشارة/i.test(msg);
        const priced = services.filter((s) => s.approved_price).slice(0, 6);
        if (!generic || priced.length === 0) {
          return decision(lang, intent, `${intro}${t(lang, "I can't verify an approved price for that. Prices for treatments are confirmed by our team, usually after a consultation. Would you like me to connect you with reception?", "لا يمكنني التحقق من سعر معتمد لذلك. يتم تأكيد أسعار العلاجات من قبل فريقنا عادةً بعد الاستشارة. هل تود التواصل مع الاستقبال؟")}`);
        }
        return decision(lang, intent, `${intro}${t(lang, "Approved prices:", "الأسعار المعتمدة:")}\n${priced.map((s) => `• ${s.name}: ${s.approved_price}`).join("\n")}\n${t(lang, "Which service are you interested in?", "ما الخدمة التي تهمك؟")}`, { lead_stage_suggestion: "CONTACTED" });
      }

      case "service_inquiry": {
        const list = (matchedService ? services.filter((s) => s.category === matchedService.category) : services).slice(0, 8);
        if (list.length === 0) return this.cannotVerify(lang, intent, intro);
        return decision(lang, intent, `${intro}${t(lang, "We offer:", "نقدم:")}\n${list.map((s) => `• ${s.name}${s.requires_consultation ? t(lang, " (consultation required)", " (تتطلب استشارة)") : ""}`).join("\n")}\n${t(lang, "Would you like to book a consultation?", "هل تود حجز استشارة؟")}`, { service_interest: matchedService?.name ?? null, lead_stage_suggestion: "CONTACTED" });
      }

      case "appointment_booking": {
        if (!matchedService) {
          const consults = services.filter((s) => !s.requires_consultation).slice(0, 6);
          return decision(lang, intent, `${intro}${t(lang, "I'd be happy to help you book. Which service would you like?", "يسعدني مساعدتك في الحجز. ما الخدمة التي تريدها؟")}\n${consults.map((s) => `• ${s.name}`).join("\n")}`, { lead_stage_suggestion: "QUALIFIED" });
        }
        const info = await this.clinicInfo(input);
        const branchCandidates = await this.branchesForService(input, matchedService.id, info);
        const branch = this.matchBranch(msg, branchCandidates) ?? branchCandidates[0];
        if (!branch) return this.cannotVerify(lang, intent, intro);
        const slots = await this.slots(input, matchedService.id, branch.id);
        if (slots.length === 0) {
          return decision(lang, intent, `${intro}${t(lang, `I couldn't find available times for ${matchedService.name} at ${branch.name} in the next 7 days. I've asked reception to contact you.`, `لم أجد مواعيد متاحة لخدمة ${matchedService.name} في ${branch.name} خلال الأيام السبعة القادمة. طلبت من الاستقبال التواصل معك.`)}`, { requires_human: true, handover_reason: "FAILED_OPERATION", service_interest: matchedService.name });
        }
        return decision(lang, intent, `${intro}${t(lang, `Available times for ${matchedService.name} at ${branch.name}:`, `المواعيد المتاحة لخدمة ${matchedService.name} في ${branch.name}:`)}\n${slots.slice(0, 4).map((s) => `${s.option}) ${s.label}`).join("\n")}\n${t(lang, "Reply with the option number to choose a time.", "أرسل رقم الخيار لاختيار الموعد.")}`, {
          lead_stage_suggestion: "APPOINTMENT_REQUESTED", service_interest: matchedService.name, proposed_actions: [{ type: "CREATE_BOOKING_REQUEST", note: "Slots offered; awaiting selection" }],
        });
      }

      case "appointment_reschedule":
      case "appointment_cancellation":
      case "appointment_status": {
        const ref = /\bA-\d{4,8}\b/i.exec(msg)?.[0];
        if (!ref) {
          return decision(lang, intent, `${intro}${t(lang, "I can help with that. For your security, please share your appointment reference (for example A-000123).", "يمكنني المساعدة في ذلك. حفاظاً على أمانك، يرجى مشاركة رقم مرجع الموعد (مثال: A-000123).")}`);
        }
        const r = await input.runTool("get_authorized_appointment", { reference: ref.toUpperCase() });
        const appt = r.ok ? (r.data as { found: boolean; appointment_id?: string; reference?: string; status?: string; when?: string; service?: string; service_id?: string; branch_id?: string }) : { found: false };
        if (!appt.found || !appt.appointment_id) {
          return decision(lang, intent, `${intro}${t(lang, "I couldn't find that appointment for your contact details. I've asked reception to help.", "لم أتمكن من العثور على هذا الموعد لبيانات الاتصال الخاصة بك. طلبت من الاستقبال المساعدة.")}`, { requires_human: true, handover_reason: "UNVERIFIED_INFORMATION" });
        }
        if (intent === "appointment_status") {
          return decision(lang, intent, `${intro}${t(lang, `Your ${appt.service} appointment ${appt.reference} is ${appt.status?.toLowerCase().replace("_", " ")} for ${appt.when}.`, `موعدك ${appt.reference} لخدمة ${appt.service} بتاريخ ${appt.when} — الحالة: ${appt.status}.`)}`);
        }
        if (intent === "appointment_cancellation") {
          await input.runTool("cancel_appointment", { appointment_id: appt.appointment_id });
          return decision(lang, intent, `${intro}${t(lang, `To confirm: cancel ${appt.service} appointment ${appt.reference} on ${appt.when}? Reply YES to confirm.`, `للتأكيد: إلغاء موعد ${appt.service} رقم ${appt.reference} بتاريخ ${appt.when}؟ أرسل "نعم" للتأكيد.`)}`, { proposed_actions: [{ type: "CANCEL", note: appt.reference ?? null }] });
        }
        const slots = await this.slots(input, appt.service_id!, appt.branch_id!, appt.appointment_id);
        if (slots.length === 0) return decision(lang, intent, t(lang, "I couldn't find alternative times this week. I've asked reception to help.", "لم أجد أوقاتاً بديلة هذا الأسبوع. طلبت من الاستقبال المساعدة."), { requires_human: true, handover_reason: "FAILED_OPERATION" });
        return decision(lang, intent, `${intro}${t(lang, `Available new times for ${appt.reference}:`, `المواعيد الجديدة المتاحة للموعد ${appt.reference}:`)}\n${slots.slice(0, 4).map((s) => `${s.option}) ${s.label}`).join("\n")}\n${t(lang, "Reply with the option number.", "أرسل رقم الخيار.")}`, { proposed_actions: [{ type: "RESCHEDULE", note: appt.reference ?? null }] });
      }

      case "clinic_information":
      case "unknown":
      default: {
        const r = await input.runTool("search_knowledge_base", { query: msg.slice(0, 300) });
        const hits = r.ok ? (r.data as Array<{ document_id: string; title: string; excerpt: string; score: number }>) : [];
        const strong = hits.filter((h) => h.score >= 0.18);
        if (strong.length > 0) {
          const top = strong[0]!;
          const excerpt = top.excerpt.replace(/^#+\s.*$/gm, "").replace(/\*\*/g, "").replace(/\n{2,}/g, "\n").trim().slice(0, 420);
          return decision(lang, intent === "unknown" ? "clinic_information" : intent, `${intro}${t(lang, `From our clinic information (${top.title}):`, `من معلومات العيادة (${top.title}):`)}\n${excerpt}`, { source_document_ids: [...new Set(strong.map((h) => h.document_id))].slice(0, 3) });
        }
        const handover = input.unknownStreak + 1 >= 2;
        return decision(lang, "unknown", `${intro}${t(lang, "I'm sorry, I can't verify that from our approved clinic information.", "عذراً، لا يمكنني التحقق من ذلك من معلومات العيادة المعتمدة.")} ${handover ? t(lang, "I've asked a receptionist to help you.", "طلبت من موظف الاستقبال مساعدتك.") : t(lang, "Would you like me to connect you with a receptionist?", "هل تود التواصل مع موظف الاستقبال؟")}`, handover ? { requires_human: true, handover_reason: "REPEATED_MISUNDERSTANDING" } : {});
      }
    }
  }

  private cannotVerify(lang: "en" | "ar", intent: Intent, intro: string) {
    return decision(lang, intent, `${intro}${t(lang, "I can't verify that right now. Would you like me to connect you with a receptionist?", "لا يمكنني التحقق من ذلك الآن. هل تود التواصل مع موظف الاستقبال؟")}`);
  }

  private async services(input: ProviderInput): Promise<ServiceRow[]> {
    const r = await input.runTool("list_services", {});
    return r.ok ? (r.data as ServiceRow[]) : [];
  }

  private async clinicInfo(input: ProviderInput): Promise<BranchInfo[]> {
    const r = await input.runTool("get_clinic_information", {});
    return r.ok ? ((r.data as { branches: BranchInfo[] }).branches ?? []) : [];
  }

  private async kb(input: ProviderInput, query: string): Promise<string[]> {
    const r = await input.runTool("search_knowledge_base", { query });
    return r.ok ? [...new Set((r.data as Array<{ document_id: string }>).map((h) => h.document_id))].slice(0, 2) : [];
  }

  private async branchesForService(input: ProviderInput, serviceId: string, info: BranchInfo[]): Promise<BranchInfo[]> {
    const r = await input.runTool("get_service_details", { service_id: serviceId });
    if (!r.ok) return info;
    const ids = new Set((r.data as { branches: Array<{ id: string }> }).branches.map((b) => b.id));
    return info.filter((b) => ids.has(b.id));
  }

  private async slots(input: ProviderInput, serviceId: string, branchId: string, rescheduleAppointmentId?: string): Promise<SlotRow[]> {
    const r = await input.runTool("get_available_slots", { service_id: serviceId, branch_id: branchId, ...(rescheduleAppointmentId ? { reschedule_appointment_id: rescheduleAppointmentId } : {}) });
    return r.ok ? (r.data as SlotRow[]) : [];
  }

  private matchService(text: string, services: ServiceRow[]): ServiceRow | undefined {
    const lower = text.toLowerCase();
    const byName = services.find((s) => lower.includes(s.name.toLowerCase()));
    if (byName) return byName;
    for (const [re, slugs] of SERVICE_KEYWORDS) {
      if (!re.test(text)) continue;
      for (const slug of slugs) {
        const svc = services.find((s) => s.slug === slug);
        if (svc) return svc;
      }
    }
    return undefined;
  }

  private matchBranch<T extends { name: string }>(text: string, branches: T[]): T | undefined {
    for (const [re, nameRe] of BRANCH_KEYWORDS) if (re.test(text)) return branches.find((b) => nameRe.test(b.name));
    return undefined;
  }
}
