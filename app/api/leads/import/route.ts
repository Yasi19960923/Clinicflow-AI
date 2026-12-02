import { z } from "zod";
import Papa from "papaparse";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { normalizeEmail, normalizePhone } from "@/features/contacts/phone";
import { createLead, applyScoringRules, LEAD_SOURCES, type LeadSource } from "@/features/leads/service";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ csv: z.string().min(1).max(500_000), mode: z.enum(["preview", "commit"]) });

type Row = { line: number; fullName: string; phone: string | null; email: string | null; source: LeadSource; language: "en" | "ar"; errors: string[]; duplicateOf: string | null };

/**
 * Two-step CSV import: `preview` validates every row and flags duplicates
 * without writing anything; `commit` re-validates and inserts only valid,
 * non-duplicate rows. Columns: full_name, phone, email, source, language.
 */
export const POST = authed({ permission: "leads:import", rateLimit: { limit: 20, windowSeconds: 300 } }, async (req, ctx) => {
  const b = await readJson(req, schema, 600_000);
  const parsed = Papa.parse<Record<string, string>>(b.csv, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, "_") });
  if (parsed.data.length === 0) throw new AppError("VALIDATION_FAILED", "The CSV has no data rows.");
  if (parsed.data.length > 1000) throw new AppError("VALIDATION_FAILED", "Import is limited to 1,000 rows per file.");
  const result = await withUser(ctx.userId, async (tx) => {
    const existing = await tx<Array<{ id: string; phone_e164: string | null; email: string | null }>>`select id, phone_e164, lower(email) as email from contacts where organization_id = ${ctx.orgId} and merged_into_id is null`;
    const byPhone = new Map(existing.filter((e) => e.phone_e164).map((e) => [e.phone_e164!, e.id]));
    const byEmail = new Map(existing.filter((e) => e.email).map((e) => [e.email!, e.id]));
    const seenInFile = new Set<string>();
    const rows: Row[] = parsed.data.map((r, i) => {
      const errors: string[] = [];
      const fullName = (r.full_name ?? r.name ?? "").trim().slice(0, 120);
      if (!fullName) errors.push("Missing full_name");
      const phone = r.phone ? normalizePhone(r.phone) : null;
      if (r.phone && !phone) errors.push("Invalid phone");
      const email = r.email ? normalizeEmail(r.email) : null;
      if (r.email && !email) errors.push("Invalid email");
      if (!phone && !email) errors.push("Phone or email required");
      const sourceRaw = (r.source ?? "MANUAL").trim().toUpperCase().replace(/\s+/g, "_");
      const source = (LEAD_SOURCES as readonly string[]).includes(sourceRaw) ? (sourceRaw as LeadSource) : "MANUAL";
      const language = (r.language ?? "en").trim().toLowerCase() === "ar" ? "ar" : "en";
      const key = phone ?? email ?? `row${i}`;
      const duplicateOf = (phone && byPhone.get(phone)) || (email && byEmail.get(email)) || (seenInFile.has(key) ? "file" : null);
      seenInFile.add(key);
      return { line: i + 2, fullName, phone, email, source, language, errors, duplicateOf };
    });
    const valid = rows.filter((r) => r.errors.length === 0 && !r.duplicateOf);
    if (b.mode === "preview") return { rows: rows.slice(0, 200), summary: { total: rows.length, valid: valid.length, invalid: rows.filter((r) => r.errors.length).length, duplicates: rows.filter((r) => r.duplicateOf).length } };
    let created = 0;
    for (const r of valid) {
      const [c] = await tx<{ id: string }[]>`insert into contacts (organization_id, full_name, phone_e164, email, preferred_language, whatsapp_wa_id)
        values (${ctx.orgId}, ${r.fullName}, ${r.phone}, ${r.email}, ${r.language}, ${r.phone ? r.phone.slice(1) : null}) returning id`;
      await tx`insert into contact_preferences (organization_id, contact_id, channel, marketing_opt_in, service_messages_opt_in) values (${ctx.orgId}, ${c!.id}, 'WHATSAPP', false, true)`;
      const lead = await createLead(tx, ctx.orgId, { contactId: c!.id, source: r.source }, { userId: ctx.userId, source: "IMPORT" }, ctx.correlationId);
      await applyScoringRules(tx, ctx.orgId, lead.id, ["CONTACT_INFO_PROVIDED"], ctx.userId);
      created++;
    }
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "leads.imported", "lead", null, { created, skipped: rows.length - created }, ctx.correlationId);
    return { created, skipped: rows.length - created };
  });
  return ok(result);
});
