import { z } from "zod";
import { authed, ok, parseQuery, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { findDuplicates, normalizeEmail, normalizePhone } from "@/features/contacts/phone";
import { writeAudit } from "@/features/audit/log";
import { withUser } from "@/lib/db";

const q = z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(10).max(100).default(25) });

export const GET = authed({ permission: "leads:read" }, async (req, ctx) => {
  const p = parseQuery(req, q);
  const s = p.q ? `%${p.q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const rows = await withUser(ctx.userId, (tx) => tx`
    select id, full_name, phone_e164, email, preferred_language, preferred_channel, last_inbound_at, created_at from contacts
    where organization_id = ${ctx.orgId} and merged_into_id is null and archived_at is null
      and (${s}::text is null or full_name ilike ${s} or phone_e164 ilike ${s} or email ilike ${s})
    order by created_at desc limit ${p.pageSize} offset ${(p.page - 1) * p.pageSize}`);
  return ok({ rows, page: p.page });
});

const createSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().max(254).nullable().optional(),
  preferredLanguage: z.enum(["en", "ar"]).default("en"),
  preferredChannel: z.enum(["WHATSAPP", "EMAIL", "PHONE", "WEBSITE"]).nullable().optional(),
});

/** Create a contact (administrative details only). Exact duplicates (same phone/email) are rejected, never auto-merged. */
export const POST = authed({ permission: "leads:write" }, async (req, ctx) => {
  const b = await readJson(req, createSchema);
  const phone = b.phone ? normalizePhone(b.phone) : null;
  const email = b.email ? normalizeEmail(b.email) : null;
  if (b.phone && !phone) throw new AppError("VALIDATION_FAILED", "Enter a valid phone number.");
  if (b.email && !email) throw new AppError("VALIDATION_FAILED", "Enter a valid email address.");
  const created = await withUser(ctx.userId, async (tx) => {
    const candidates = await tx<Array<{ id: string; full_name: string; phone_e164: string | null; email: string | null }>>`
      select id, full_name, phone_e164, email from contacts where organization_id = ${ctx.orgId} and merged_into_id is null and archived_at is null
        and (phone_e164 = ${phone} or lower(email) = ${email}) limit 5`;
    const exact = findDuplicates({ fullName: b.fullName, phone, email }, candidates.map((c) => ({ id: c.id, fullName: c.full_name, phone: c.phone_e164, email: c.email }))).filter((d) => d.confidence === "EXACT");
    if (exact.length) throw new AppError("CONFLICT", "A contact with this phone or email already exists.", { duplicateIds: exact.map((d) => d.id) });
    const [c] = await tx<{ id: string }[]>`insert into contacts (organization_id, full_name, phone_e164, email, preferred_language, preferred_channel, whatsapp_wa_id)
      values (${ctx.orgId}, ${b.fullName}, ${phone}, ${email}, ${b.preferredLanguage}, ${b.preferredChannel ?? null}, ${phone ? phone.slice(1) : null}) returning id`;
    await tx`insert into contact_preferences (organization_id, contact_id, channel, marketing_opt_in, service_messages_opt_in) values (${ctx.orgId}, ${c!.id}, 'WHATSAPP', false, true)`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "contact.created", "contact", c!.id, {}, ctx.correlationId);
    return c!;
  });
  return ok(created, { status: 201 });
});
