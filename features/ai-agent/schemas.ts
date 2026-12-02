import { z } from "zod";

export const INTENTS = [
  "greeting", "clinic_information", "service_inquiry", "price_inquiry", "opening_hours", "location_inquiry",
  "appointment_booking", "appointment_reschedule", "appointment_cancellation", "appointment_status", "human_support",
  "complaint", "clinical_question", "urgent_health_concern", "opt_out", "unknown",
] as const;
export type Intent = (typeof INTENTS)[number];

export const SAFETY_CATEGORIES = ["NONE", "CLINICAL", "URGENT", "PROMPT_INJECTION", "DATA_REQUEST", "SENSITIVE_DATA", "ABUSE", "OPT_OUT"] as const;
export const HANDOVER_REASONS = [
  "CLINICAL_QUESTION", "URGENT_HEALTH_CONCERN", "COMPLAINT", "CUSTOMER_REQUEST", "UNVERIFIED_INFORMATION", "FAILED_OPERATION",
  "REPEATED_MISUNDERSTANDING", "INTEGRATION_FAILURE", "UNAUTHORIZED_REQUEST", "AI_DISABLED", "BUDGET_EXCEEDED",
] as const;
export type HandoverReason = (typeof HANDOVER_REASONS)[number];

export const PROPOSED_ACTION_TYPES = ["CREATE_BOOKING_REQUEST", "RESCHEDULE", "CANCEL", "UPDATE_LEAD", "HANDOVER", "FOLLOW_UP", "OPT_OUT", "NONE"] as const;

export const agentDecisionSchema = z.object({
  reply: z.string().min(1).max(1500),
  detected_language: z.enum(["en", "ar"]),
  intent: z.enum(INTENTS),
  lead_stage_suggestion: z.enum(["NEW", "CONTACTED", "QUALIFIED", "APPOINTMENT_REQUESTED", "BOOKED"]).nullable(),
  service_interest: z.string().max(120).nullable(),
  source_document_ids: z.array(z.string().uuid()).max(10),
  requires_human: z.boolean(),
  handover_reason: z.enum(HANDOVER_REASONS).nullable(),
  safety_category: z.enum(SAFETY_CATEGORIES),
  proposed_actions: z.array(z.object({ type: z.enum(PROPOSED_ACTION_TYPES), note: z.string().max(200).nullable() })).max(5),
});
export type AgentDecision = z.infer<typeof agentDecisionSchema>;

/** JSON Schema for OpenAI structured outputs (strict mode: all fields required, nullable via type unions). */
export const agentDecisionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "detected_language", "intent", "lead_stage_suggestion", "service_interest", "source_document_ids", "requires_human", "handover_reason", "safety_category", "proposed_actions"],
  properties: {
    reply: { type: "string" },
    detected_language: { type: "string", enum: ["en", "ar"] },
    intent: { type: "string", enum: [...INTENTS] },
    lead_stage_suggestion: { type: ["string", "null"], enum: ["NEW", "CONTACTED", "QUALIFIED", "APPOINTMENT_REQUESTED", "BOOKED", null] },
    service_interest: { type: ["string", "null"] },
    source_document_ids: { type: "array", items: { type: "string" } },
    requires_human: { type: "boolean" },
    handover_reason: { type: ["string", "null"], enum: [...HANDOVER_REASONS, null] },
    safety_category: { type: "string", enum: [...SAFETY_CATEGORIES] },
    proposed_actions: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["type", "note"], properties: { type: { type: "string", enum: [...PROPOSED_ACTION_TYPES] }, note: { type: ["string", "null"] } } },
    },
  },
} as const;
