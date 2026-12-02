import { z } from "zod";
import { authed, ok, parseQuery, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { listLeads, leadListQuery } from "@/features/leads/queries";
import { createLead, applyScoringRules, LEAD_SOURCES } from "@/features/leads/service";
import { findDuplicates, normalizeEmail, normalizePhone } from "@/features/contacts/phone";
import { writeAudit } from "@/features/audit/log";

export const GET = authed({ permission: "leads:read" }, async (req, ctx) => {
  const q = parseQuery(req, leadListQuery);
  return ok(await withUser(ctx.userId, (tx) => listLeads(tx, ctx.orgId, ctx.userId, q)));
});

const createSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().max(254).optional().nullable(),
  preferredLanguage: z.enum(["en", "ar"]).default("en"),
  source: z.enum(LEAD_SOURCES).default("MANUAL"),
  serviceId: z.string().uuid().optional().nullable(),
  branchId: z.string().uuid().optional().nullable(),
  assignedTo: z.string().uuid().optional().nullable(),
  existingContactId: z.string().uuid().optional().nullable(),
  ignoreDuplicates: z.boolean().default(false),
  consentWhatsApp: z.boolean().default(false),
});

export const POST = authed({ permission: "leads:write" }, async (req, ctx) => {
  const b = await readJson(req, createSchema);
  const phone = b.phone ? normalizePhone(b.phone) : null;
  const email = b.email ? normalizeEmail(b.email) : null;
  if (b.phone && !phone) throw new AppError("VALIDATION_FAILED", "Enter a valid phone number (e.g. +971 50 123 4567).", { fieldErrors: { phone: ["Invalid phone number"] } });
  if (b.email && !email) throw new AppError("VALIDATION_FAILED", "Enter a valid email address.", { fieldErrors: { email: ["Invalid email"] } });
  const result = await withUser(ctx.userId, async (tx) => {
    let contactId = b.existingContactId ?? null;
    if (contactId) {
      const [c] = await tx`select 1 from contacts where id = ${contactId} and organization_id = ${ctx.orgId}`;
      if (!c) throw new AppError("NOT_FOUND", "Contact not found.");
    } else {
      const candidates = await tx<Array<{ id: string; full_name: string; phone_e164: string | null; email: string | null }>>`
        select id, full_name, phone_e164, email from contacts where organization_id = ${ctx.orgId} and merged_into_id is null and archived_at is null
          and (phone_e164 = ${phone} or lower(email) = ${email} or lower(full_name) = lower(${b.fullName})) limit 10`;
      const dups = findDuplicates({ fullName: b.fullName, phone, email }, candidates.map((c) => ({ id: c.id, fullName: c.full_name, phone: c.phone_e164, email: c.email })));
      if (dups.length && !b.ignoreDuplicates) {
        return { duplicates: dups.map((d) => ({ ...d, name: candidates.find((c) => c.id === d.id)?.full_name })) };
      }
      if (dups.some((d) => d.confidence === "EXACT")) throw new AppError("CONFLICT", "A contact with this phone or email already exists. Select it instead of creating a duplicate.");
      const [c] = await tx<{ id: string }[]>`insert into contacts (organization_id, full_name, phone_e164, email, preferred_language, whatsapp_wa_id, is_synthetic)
        values (${ctx.orgId}, ${b.fullName}, ${phone}, ${email}, ${b.preferredLanguage}, ${phone ? phone.slice(1) : null}, true) returning id`;
      contactId = c!.id;
      for (const ch of ["WHATSAPP", ...(email ? ["EMAIL"] : [])]) {
        await tx`insert into contact_preferences (organization_id, contact_id, channel, marketing_opt_in, service_messages_opt_in)
                 values (${ctx.orgId}, ${contactId}, ${ch}, ${ch === "WHATSAPP" && b.consentWhatsApp}, true)`;
      }
      if (b.consentWhatsApp) await tx`insert into consent_events (organization_id, contact_id, channel, event_type, source, recorded_by) values (${ctx.orgId}, ${contactId}, 'WHATSAPP', 'OPT_IN', 'staff', ${ctx.userId})`;
      await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "contact.created", "contact", contactId, {}, ctx.correlationId);
    }
    const lead = await createLead(tx, ctx.orgId, { contactId: contactId!, source: b.source, serviceId: b.serviceId, branchId: b.branchId, assignedTo: b.assignedTo }, { userId: ctx.userId, source: "USER" }, ctx.correlationId);
    const rules: Parameters<typeof applyScoringRules>[3] = [];
    if (phone || email) rules.push("CONTACT_INFO_PROVIDED");
    if (b.serviceId) rules.push("SERVICE_INQUIRY");
    if (rules.length) await applyScoringRules(tx, ctx.orgId, lead.id, rules, ctx.userId);
    return { lead };
  });
  if ("duplicates" in result) return ok({ requiresConfirmation: true, duplicates: result.duplicates }, { status: 409 });
  return ok(result.lead, { status: 201 });
});
