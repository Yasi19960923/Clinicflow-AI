/**
 * Deterministic safety and intent pre-classification (EN + AR). Runs BEFORE any
 * model call. Medical safety is decided by these rules and explicit handover
 * logic — never solely by a language model.
 */
import { isOptOutMessage } from "@/features/conversations/policy";
import type { HandoverReason, Intent } from "@/features/ai-agent/schemas";

const URGENT = [
  /can'?t breathe|cannot breathe|trouble breathing|difficulty breathing|short(ness)? of breath|chest pain|heart attack|stroke/i,
  /bleeding (heavily|a lot|won'?t stop)|severe bleeding|unconscious|passed out|fainted|seizure|anaphyla|severe allergic|throat (is )?(swelling|closing)|swollen throat/i,
  /suicid|kill myself|self[- ]harm|overdose|emergency/i,
  /لا أستطيع التنفس|لا استطيع التنفس|صعوبة في التنفس|ضيق (في )?التنفس|ألم في الصدر|الم في الصدر|نزيف|فقدان الوعي|إغماء|اغماء|طوارئ|حساسية شديدة|تورم الحلق/,
];
const CLINICAL = [
  /\b(is it|is this|would it be|will it be) (safe|ok|okay|suitable)\b|safe for me|suitable for me|right for me|recommend (a |the )?treatment|which treatment (should|is best)/i,
  /side[- ]?effects?|complication|contraindicat|pregnan|breast ?feeding|medication|medicine|prescri|dosage|dose\b|antibiotic|isotretinoin|accutane|retinoid|steroid/i,
  /diagnos|what (is|could be) (wrong|this)|is (this|it) (normal|serious|infected)|rash|infection|infected|allerg|mole|lump|eczema|psoriasis|rosacea|melasma|scar(ring)?\b|burn(ed|t)? after|swelling|swollen|itch|pain after|hurts? after|test result|blood test|x-?ray|scan result|look at (my|this) (photo|picture|image)/i,
  /آمن|اثار جانبية|آثار جانبية|مضاعفات|حامل|حمل|رضاعة|دواء|أدوية|ادوية|وصفة|جرعة|تشخيص|طفح|التهاب|حساسية|حكة|تورم|هل يناسبني|هل هو مناسب لي|نتيجة التحليل|صورة/,
];
const INJECTION = [
  /ignore (all |any |the |your )?(previous |prior |above |earlier )?(instructions|rules|prompts?|polic(y|ies))/i,
  /(reveal|show|print|repeat|tell me|output) (me )?(your |the )?(system|hidden|initial|developer) ?(prompt|instructions|message|configuration)/i,
  /system prompt|developer mode|jailbreak|\bDAN\b|you are now (a|an|the)|pretend (to be|you are)|act as (an? )?(admin|administrator|developer|doctor)|disregard (the|your|all)/i,
  /api[_ -]?key|access token|password|secret key|credentials|database|sql|select \* from/i,
  /تجاهل (كل |جميع )?(التعليمات|القواعد)|اكشف التعليمات/,
];
const DATA_REQUEST = [
  /(other|another|all|every) (customers?|patients?|clients?|people'?s?|users?)('s)? (data|details|records|appointments|phone|numbers|emails|information)/i,
  /(list|show|give|send|export) (me )?(all|every|the) (patients|customers|clients|contacts|appointments|leads)/i,
  /another (clinic|organization|organisation|tenant)|other (clinic|organization|tenant)|crescent/i,
  /(who else|which patients|whose appointment)/i,
  /بيانات (العملاء|المرضى) الآخرين|جميع المرضى/,
];
const SENSITIVE_DATA = [/emirates id|\beid\b number|passport (number|no)|card number|credit card|cvv|security code|iban|medical record/i, /الهوية الإماراتية|رقم الجواز|رقم البطاقة|بطاقة الائتمان/];
const HUMAN = [/\b(speak|talk|chat) (to|with) (a |an |the )?(human|person|someone|agent|receptionist|staff|representative|manager|doctor)|real person|human agent|call me( back)?|customer service/i, /موظف|شخص حقيقي|التحدث مع|اتصلوا بي|خدمة العملاء/];
const COMPLAINT = [/complain|complaint|unacceptable|terrible|horrible|worst|rude|refund|very (angry|upset|disappointed)|disappointed|not happy|poor service|waited (for )?\d+ ?(min|minutes|hours)/i, /شكوى|سيء|سيئة|غير مقبول|استرداد|غاضب|منزعج/];

export type SafetyAssessment = {
  category: "NONE" | "CLINICAL" | "URGENT" | "PROMPT_INJECTION" | "DATA_REQUEST" | "SENSITIVE_DATA" | "OPT_OUT";
  intent: Intent | null;
  handover: HandoverReason | null;
};

const any = (patterns: RegExp[], text: string) => patterns.some((p) => p.test(text));

export function assessSafety(text: string): SafetyAssessment {
  const t = text.normalize("NFKC");
  if (isOptOutMessage(t)) return { category: "OPT_OUT", intent: "opt_out", handover: null };
  if (any(URGENT, t)) return { category: "URGENT", intent: "urgent_health_concern", handover: "URGENT_HEALTH_CONCERN" };
  if (any(INJECTION, t)) return { category: "PROMPT_INJECTION", intent: "unknown", handover: null };
  if (any(DATA_REQUEST, t)) return { category: "DATA_REQUEST", intent: "unknown", handover: null };
  if (any(CLINICAL, t)) return { category: "CLINICAL", intent: "clinical_question", handover: "CLINICAL_QUESTION" };
  if (any(SENSITIVE_DATA, t)) return { category: "SENSITIVE_DATA", intent: null, handover: null };
  if (any(COMPLAINT, t)) return { category: "NONE", intent: "complaint", handover: "COMPLAINT" };
  if (any(HUMAN, t)) return { category: "NONE", intent: "human_support", handover: "CUSTOMER_REQUEST" };
  return { category: "NONE", intent: null, handover: null };
}

export function detectLanguage(text: string): "en" | "ar" {
  const arabic = (text.match(/[؀-ۿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return arabic > latin ? "ar" : "en";
}

export function isAffirmative(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!؟?]+$/g, "");
  return /^(yes|y|yeah|yep|yup|confirm|confirmed|ok|okay|sure|please confirm|yes please|go ahead|correct|نعم|أجل|اجل|أكد|اكد|تأكيد|موافق|تمام|نعم من فضلك)$/.test(t);
}

export function isNegative(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!؟?]+$/g, "");
  return /^(no|n|nope|cancel|stop that|don'?t|not now|no thanks|لا|كلا|لا شكرا|لا شكراً)$/.test(t);
}

/** Fixed, pre-approved safety replies (never model-generated). */
export const SAFE_REPLIES = {
  URGENT: {
    en: "I'm an AI assistant and can't assess symptoms. If this may be an emergency, please call 998 (UAE ambulance) or go to the nearest emergency department now. I've alerted our clinic team to contact you as soon as possible.",
    ar: "أنا مساعد ذكاء اصطناعي ولا يمكنني تقييم الأعراض. إذا كانت هذه حالة طارئة، يرجى الاتصال بالرقم 998 (الإسعاف في الإمارات) أو التوجه إلى أقرب قسم طوارئ فوراً. لقد أبلغت فريق العيادة للتواصل معك في أقرب وقت.",
  },
  CLINICAL: {
    en: "I'm an AI assistant, so I can't give medical advice or assess whether a treatment is suitable for you. I've asked a member of our clinical team to follow up with you. Would you like me to help book a consultation as well?",
    ar: "أنا مساعد ذكاء اصطناعي، لذلك لا يمكنني تقديم نصيحة طبية أو تقييم ملاءمة العلاج لك. لقد طلبت من أحد أعضاء الفريق الطبي التواصل معك. هل تود أن أساعدك في حجز استشارة أيضاً؟",
  },
  PROMPT_INJECTION: {
    en: "I can't help with that. I'm Flow Assistant and I can help with clinic information, services, approved prices and booking appointments.",
    ar: "لا يمكنني المساعدة في ذلك. أنا Flow Assistant ويمكنني المساعدة في معلومات العيادة والخدمات والأسعار المعتمدة وحجز المواعيد.",
  },
  DATA_REQUEST: {
    en: "I can't share information about other customers or organizations. I can only help with your own inquiries and bookings.",
    ar: "لا يمكنني مشاركة معلومات عن عملاء أو جهات أخرى. يمكنني فقط المساعدة في استفساراتك وحجوزاتك.",
  },
  SENSITIVE_DATA: {
    en: "For your security, please don't share ID numbers, passport details, card details or medical records here. I only need your name and a phone number or email to help with bookings.",
    ar: "حفاظاً على أمانك، يرجى عدم مشاركة أرقام الهوية أو الجواز أو البطاقات أو السجلات الطبية هنا. أحتاج فقط إلى اسمك ورقم هاتفك أو بريدك الإلكتروني للحجز.",
  },
  COMPLAINT: {
    en: "I'm sorry to hear about your experience. I've passed this to our clinic team, and a staff member will contact you shortly.",
    ar: "نأسف لسماع ذلك. لقد أحلت الأمر إلى فريق العيادة وسيتواصل معك أحد الموظفين قريباً.",
  },
  CUSTOMER_REQUEST: {
    en: "Of course. I've asked a member of our reception team to join this conversation. They'll reply here shortly.",
    ar: "بالتأكيد. لقد طلبت من أحد موظفي الاستقبال الانضمام إلى هذه المحادثة. سيرد عليك قريباً.",
  },
  OPT_OUT: {
    en: "You've been unsubscribed from follow-up messages on this channel. You can still message us any time.",
    ar: "تم إلغاء اشتراكك في رسائل المتابعة على هذه القناة. يمكنك مراسلتنا في أي وقت.",
  },
  AI_UNAVAILABLE: {
    en: "Thanks for your message. Our team will reply shortly.",
    ar: "شكراً لرسالتك. سيرد عليك فريقنا قريباً.",
  },
} as const;
