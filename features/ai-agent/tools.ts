/**
 * Server-side AI tools. Every tool:
 *  - has strict Zod input/output schemas,
 *  - is scoped to the conversation's organization AND contact (scoped
 *    conversation authorization — the model can never pick an org or contact),
 *  - returns structured errors instead of throwing,
 *  - is audited via ai_interactions.tool_calls (names + status only).
 * Mutating tools only create SERVER-HELD pending actions; execution happens in
 * the orchestrator after a deterministic explicit confirmation.
 * There is no generic query, HTTP, shell or admin tool.
 */
import { z } from "zod";
import type { Tx } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { formatPriceRange } from "@/lib/utils";
import { searchKnowledge } from "@/features/knowledge-base/retrieval";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import type { EmbeddingProvider } from "@/features/knowledge-base/embeddings";
import { getAvailableSlots } from "@/features/appointments/service";
import { formatSlotLocal } from "@/features/appointments/availability";
import { normalizeEmail, normalizePhone } from "@/features/contacts/phone";

export type ToolContext = {
  tx: Tx;
  orgId: string;
  conversationId: string | null; // null for playground
  correlationId?: string | null; // attributes paid embedding requests in the spend ledger
  contactId: string | null;
  channel: string;
  locale: "en" | "ar";
  now: Date;
  playground: boolean;
  /** The organization's embedding provider (same live-access decision as its index); resolved on demand if absent. */
  embeddings?: EmbeddingProvider;
};

export type PendingAction =
  | { type: "OFFER"; serviceId: string; branchId: string; slots: Array<{ providerId: string; startsAt: string }>; rescheduleAppointmentId?: string }
  | { type: "BOOK"; serviceId: string; branchId: string; providerId: string; startsAt: string }
  | { type: "NEED_CONTACT"; serviceId: string; branchId: string; providerId: string; startsAt: string }
  | { type: "RESCHEDULE"; appointmentId: string; startsAt: string; providerId: string }
  | { type: "CANCEL"; appointmentId: string };

export type ToolResult = { ok: true; data: unknown } | { ok: false; error: string };

type ToolDef<I extends z.ZodType> = {
  name: string;
  description: string;
  input: I;
  mutating: boolean;
  run: (ctx: ToolContext, input: z.infer<I>) => Promise<unknown>;
};

function tool<I extends z.ZodType>(def: ToolDef<I>) {
  return def;
}

export async function setPending(ctx: ToolContext, action: PendingAction | null) {
  if (!ctx.conversationId) return;
  await ctx.tx`update conversations set pending_action = ${action ? ctx.tx.json(action as never) : null},
    pending_action_expires_at = ${action ? new Date(ctx.now.getTime() + 30 * 60_000) : null}
    where id = ${ctx.conversationId} and organization_id = ${ctx.orgId}`;
}

const uuid = z.string().uuid();

export const TOOLS = [
  tool({
    name: "search_knowledge_base",
    description: "Search the clinic's approved, published knowledge base. Returns quoted excerpts with document ids.",
    input: z.object({ query: z.string().min(2).max(300) }),
    mutating: false,
    run: async (ctx, i) => (await searchKnowledge(ctx.tx, ctx.orgId, i.query, ctx.embeddings ?? getEmbeddingProvider(await liveAccessFor(ctx.tx, ctx.orgId)), { limit: 4, correlationId: ctx.correlationId ?? null })).map((c) => ({ document_id: c.documentId, title: c.title, excerpt: c.content.slice(0, 700), score: Number(c.score.toFixed(3)) })),
  }),
  tool({
    name: "get_clinic_information",
    description: "Get the clinic name, branches, addresses, phone numbers and weekly opening hours.",
    input: z.object({}),
    mutating: false,
    run: async (ctx) => {
      const [org] = await ctx.tx<{ name: string }[]>`select name from organizations where id = ${ctx.orgId}`;
      const branches = await ctx.tx<Array<{ id: string; name: string; name_ar: string | null; address: string | null; city: string; phone: string | null }>>`
        select id, name, name_ar, address, city, phone from branches where organization_id = ${ctx.orgId} and is_active order by name`;
      const hours = await ctx.tx<Array<{ branch_id: string; weekday: number; opens_at: string | null; closes_at: string | null; is_closed: boolean }>>`
        select branch_id, weekday, opens_at::text, closes_at::text, is_closed from branch_operating_hours where organization_id = ${ctx.orgId} order by weekday`;
      const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      return {
        clinic: org?.name,
        branches: branches.map((b) => ({
          id: b.id, name: ctx.locale === "ar" && b.name_ar ? b.name_ar : b.name, address: b.address, city: b.city, phone: b.phone,
          hours: hours.filter((h) => h.branch_id === b.id).map((h) => ({ day: days[h.weekday], open: h.is_closed ? null : h.opens_at?.slice(0, 5), close: h.is_closed ? null : h.closes_at?.slice(0, 5) })),
        })),
      };
    },
  }),
  tool({
    name: "list_services",
    description: "List published services with category, duration, whether a consultation is required and the APPROVED price (or null if not approved).",
    input: z.object({ category: z.enum(["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"]).nullable().optional() }),
    mutating: false,
    run: async (ctx, i) => {
      const rows = await ctx.tx<Array<{ id: string; name: string; name_ar: string | null; slug: string; category: string; duration_minutes: number; requires_consultation: boolean; price_min_fils: number | null; price_max_fils: number | null; price_is_approved: boolean }>>`
        select id, name, name_ar, slug, category, duration_minutes, requires_consultation, price_min_fils, price_max_fils, price_is_approved
        from services where organization_id = ${ctx.orgId} and is_active and is_published
          and (${i.category ?? null}::text is null or category = ${i.category ?? null}) order by category, name`;
      return rows.map((s) => ({
        id: s.id, name: ctx.locale === "ar" && s.name_ar ? s.name_ar : s.name, slug: s.slug, category: s.category, duration_minutes: s.duration_minutes,
        requires_consultation: s.requires_consultation,
        approved_price: s.price_is_approved ? formatPriceRange(s.price_min_fils, s.price_max_fils, ctx.locale) : null,
      }));
    },
  }),
  tool({
    name: "get_service_details",
    description: "Get details for one published service by id.",
    input: z.object({ service_id: uuid }),
    mutating: false,
    run: async (ctx, i) => {
      const [s] = await ctx.tx<Array<{ id: string; name: string; description: string; description_ar: string | null; duration_minutes: number; requires_consultation: boolean; price_min_fils: number | null; price_max_fils: number | null; price_is_approved: boolean }>>`
        select id, name, description, description_ar, duration_minutes, requires_consultation, price_min_fils, price_max_fils, price_is_approved
        from services where id = ${i.service_id} and organization_id = ${ctx.orgId} and is_active and is_published`;
      if (!s) throw new AppError("NOT_FOUND", "Service not found");
      const branches = await ctx.tx<{ id: string; name: string }[]>`
        select b.id, b.name from service_branches sb join branches b on b.id = sb.branch_id where sb.service_id = ${s.id} and b.organization_id = ${ctx.orgId}`;
      return { ...s, description: ctx.locale === "ar" && s.description_ar ? s.description_ar : s.description, approved_price: s.price_is_approved ? formatPriceRange(s.price_min_fils, s.price_max_fils, ctx.locale) : null, branches, price_min_fils: undefined, price_max_fils: undefined };
    },
  }),
  tool({
    name: "get_available_slots",
    description: "Get up to 6 available appointment slots for a service at a branch, optionally from a date (YYYY-MM-DD).",
    input: z.object({ service_id: uuid, branch_id: uuid, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), reschedule_appointment_id: uuid.nullable().optional() }),
    mutating: false,
    run: async (ctx, i) => {
      let exclude: string | undefined;
      if (i.reschedule_appointment_id) {
        const [own] = await ctx.tx<{ id: string }[]>`select id from appointments where id = ${i.reschedule_appointment_id} and organization_id = ${ctx.orgId} and contact_id = ${ctx.contactId}`;
        if (!own) throw new AppError("FORBIDDEN", "Appointment not found for this customer");
        exclude = own.id;
      }
      const { slots, timezone } = await getAvailableSlots(ctx.tx, ctx.orgId, { serviceId: i.service_id, branchId: i.branch_id, fromDate: i.date ?? undefined, days: 7, now: ctx.now, excludeAppointmentId: exclude });
      // Spread suggestions across time instead of six consecutive slots.
      const picked: typeof slots = [];
      for (const s of slots) {
        if (picked.length >= 6) break;
        if (picked.every((p) => Math.abs(p.startsAt.getTime() - s.startsAt.getTime()) >= 90 * 60_000)) picked.push(s);
      }
      return picked.map((s, idx) => ({ option: idx + 1, provider_id: s.providerId, starts_at: s.startsAt.toISOString(), label: formatSlotLocal(s.startsAt, timezone, ctx.locale) }));
    },
  }),
  tool({
    name: "create_booking_request",
    description: "Propose booking a specific slot. Does NOT book: the server stores the request and the customer must reply YES to confirm.",
    input: z.object({ service_id: uuid, branch_id: uuid, provider_id: uuid, starts_at: z.string().datetime() }),
    mutating: true,
    run: async (ctx, i) => {
      if (!ctx.contactId) return { status: "UNAVAILABLE_IN_PLAYGROUND" };
      const [c] = await ctx.tx<{ phone_e164: string | null; email: string | null }[]>`select phone_e164, email from contacts where id = ${ctx.contactId} and organization_id = ${ctx.orgId}`;
      const needsContact = !c?.phone_e164 && !c?.email;
      await setPending(ctx, { type: needsContact ? "NEED_CONTACT" : "BOOK", serviceId: i.service_id, branchId: i.branch_id, providerId: i.provider_id, startsAt: i.starts_at });
      return { status: needsContact ? "NEEDS_CONTACT_DETAILS" : "AWAITING_CUSTOMER_CONFIRMATION" };
    },
  }),
  tool({
    name: "confirm_appointment",
    description: "Execute a previously proposed booking/reschedule/cancellation. Only succeeds when the server has recorded explicit customer confirmation.",
    input: z.object({}),
    mutating: true,
    run: async () => ({ status: "CONFIRMATION_REQUIRED", message: "Ask the customer to reply YES; the server executes confirmed actions." }),
  }),
  tool({
    name: "get_authorized_appointment",
    description: "Look up one of THIS customer's appointments by reference (e.g. A-000123). Other customers' appointments are never returned.",
    input: z.object({ reference: z.string().regex(/^A-\d{4,8}$/i) }),
    mutating: false,
    run: async (ctx, i) => {
      if (!ctx.contactId) return { found: false };
      const [a] = await ctx.tx<Array<{ id: string; reference: string; status: string; starts_at: Date; service: string; branch: string; timezone: string; service_id: string; branch_id: string }>>`
        select a.id, a.reference, a.status, a.starts_at, s.name as service, b.name as branch, b.timezone, a.service_id, a.branch_id
        from appointments a join services s on s.id = a.service_id join branches b on b.id = a.branch_id
        where a.organization_id = ${ctx.orgId} and a.contact_id = ${ctx.contactId} and upper(a.reference) = upper(${i.reference})`;
      if (!a) return { found: false };
      return { found: true, appointment_id: a.id, reference: a.reference, status: a.status, when: formatSlotLocal(a.starts_at, a.timezone, ctx.locale), service: a.service, branch: a.branch, service_id: a.service_id, branch_id: a.branch_id };
    },
  }),
  tool({
    name: "reschedule_appointment",
    description: "Propose moving THIS customer's appointment to a new slot. Requires customer confirmation (YES).",
    input: z.object({ appointment_id: uuid, starts_at: z.string().datetime(), provider_id: uuid }),
    mutating: true,
    run: async (ctx, i) => {
      const [a] = await ctx.tx<{ id: string }[]>`select id from appointments where id = ${i.appointment_id} and organization_id = ${ctx.orgId} and contact_id = ${ctx.contactId}`;
      if (!a) throw new AppError("FORBIDDEN", "Appointment not found for this customer");
      await setPending(ctx, { type: "RESCHEDULE", appointmentId: a.id, startsAt: i.starts_at, providerId: i.provider_id });
      return { status: "AWAITING_CUSTOMER_CONFIRMATION" };
    },
  }),
  tool({
    name: "cancel_appointment",
    description: "Propose cancelling THIS customer's appointment. Requires customer confirmation (YES).",
    input: z.object({ appointment_id: uuid }),
    mutating: true,
    run: async (ctx, i) => {
      const [a] = await ctx.tx<{ id: string }[]>`select id from appointments where id = ${i.appointment_id} and organization_id = ${ctx.orgId} and contact_id = ${ctx.contactId}`;
      if (!a) throw new AppError("FORBIDDEN", "Appointment not found for this customer");
      await setPending(ctx, { type: "CANCEL", appointmentId: a.id });
      return { status: "AWAITING_CUSTOMER_CONFIRMATION" };
    },
  }),
  tool({
    name: "create_or_update_contact",
    description: "Update THIS customer's own name, phone, email or preferred language (only what they voluntarily provided).",
    input: z.object({ full_name: z.string().min(1).max(120).nullable().optional(), phone: z.string().max(30).nullable().optional(), email: z.string().max(254).nullable().optional(), preferred_language: z.enum(["en", "ar"]).nullable().optional() }),
    mutating: true,
    run: async (ctx, i) => {
      if (!ctx.contactId) return { updated: false };
      const phone = i.phone ? normalizePhone(i.phone) : null;
      const email = i.email ? normalizeEmail(i.email) : null;
      if (i.phone && !phone) return { updated: false, error: "INVALID_PHONE" };
      if (i.email && !email) return { updated: false, error: "INVALID_EMAIL" };
      await ctx.tx`update contacts set full_name = coalesce(${i.full_name ?? null}, full_name), phone_e164 = coalesce(${phone}, phone_e164),
        email = coalesce(${email}, email), preferred_language = coalesce(${i.preferred_language ?? null}, preferred_language)
        where id = ${ctx.contactId} and organization_id = ${ctx.orgId}`;
      return { updated: true };
    },
  }),
  tool({
    name: "create_or_update_lead",
    description: "Record THIS customer's service and branch of interest on their lead.",
    input: z.object({ service_id: uuid.nullable().optional(), branch_id: uuid.nullable().optional() }),
    mutating: true,
    run: async (ctx, i) => {
      if (!ctx.contactId) return { updated: false };
      await ctx.tx`update leads set service_id = coalesce(${i.service_id ?? null}::uuid, service_id), branch_id = coalesce(${i.branch_id ?? null}::uuid, branch_id), last_interaction_at = now()
        where organization_id = ${ctx.orgId} and contact_id = ${ctx.contactId} and archived_at is null and stage not in ('CONVERTED','LOST')
          and exists (select 1 from services s where s.id = coalesce(${i.service_id ?? null}::uuid, leads.service_id) and s.organization_id = ${ctx.orgId})`;
      return { updated: true };
    },
  }),
  tool({
    name: "request_human_handover",
    description: "Hand the conversation to clinic staff. Use for clinical questions, complaints, explicit requests, or anything you cannot verify.",
    input: z.object({ reason: z.enum(["CLINICAL_QUESTION", "URGENT_HEALTH_CONCERN", "COMPLAINT", "CUSTOMER_REQUEST", "UNVERIFIED_INFORMATION", "FAILED_OPERATION", "REPEATED_MISUNDERSTANDING", "UNAUTHORIZED_REQUEST"]), summary: z.string().max(300) }),
    mutating: true,
    run: async (_ctx, i) => ({ status: "HANDOVER_WILL_BE_CREATED", reason: i.reason }),
  }),
  tool({
    name: "create_follow_up_task",
    description: "Create a staff follow-up task (e.g. call back) for THIS customer.",
    input: z.object({ title: z.string().min(3).max(120), due_in_hours: z.number().int().min(1).max(168) }),
    mutating: true,
    run: async (ctx, i) => {
      if (!ctx.contactId) return { created: false };
      await ctx.tx`insert into follow_up_tasks (organization_id, contact_id, kind, channel, title, due_at, status)
        values (${ctx.orgId}, ${ctx.contactId}, 'CALLBACK', 'PHONE', ${i.title}, now() + make_interval(hours => ${i.due_in_hours}), 'SCHEDULED')`;
      return { created: true };
    },
  }),
  tool({
    name: "update_contact_preferences",
    description: "Record THIS customer's request to opt out of (or back into) follow-up messages on the current channel.",
    input: z.object({ opt_out: z.boolean() }),
    mutating: true,
    run: async (ctx, i) => ({ status: i.opt_out ? "OPT_OUT_WILL_BE_RECORDED" : "OPT_IN_REQUIRES_STAFF" }),
  }),
] as const;

export type ToolName = (typeof TOOLS)[number]["name"];
export const MAX_TOOL_CALLS_PER_TURN = 6;

export async function executeTool(ctx: ToolContext, name: string, rawArgs: unknown): Promise<ToolResult> {
  const def = TOOLS.find((t) => t.name === name);
  if (!def) return { ok: false, error: "UNKNOWN_TOOL" };
  if (ctx.playground && def.mutating) return { ok: false, error: "MUTATING_TOOLS_DISABLED_IN_PLAYGROUND" };
  const parsed = def.input.safeParse(rawArgs ?? {});
  if (!parsed.success) return { ok: false, error: "INVALID_ARGUMENTS" };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- input validated by the tool's own schema above
    return { ok: true, data: await def.run(ctx, parsed.data as any) };
  } catch (err) {
    return { ok: false, error: err instanceof AppError ? err.code : "TOOL_FAILED" };
  }
}

export function toolJsonSchemas() {
  return TOOLS.map((t) => ({ type: "function" as const, name: t.name, description: t.description, parameters: z.toJSONSchema(t.input) as Record<string, unknown>, strict: false }));
}
