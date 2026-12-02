import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError, notFound } from "@/lib/api/errors";
import { normalizeEmail, normalizePhone } from "@/features/contacts/phone";
import { writeAudit } from "@/features/audit/log";
import { recordOptOut } from "@/features/conversations/pipeline";

const schema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().max(254).nullable().optional(),
  preferredLanguage: z.enum(["en", "ar"]).optional(),
  preferences: z.array(z.object({ channel: z.enum(["WHATSAPP", "EMAIL", "PHONE", "WEBSITE", "INSTAGRAM", "FACEBOOK"]), marketingOptIn: z.boolean(), serviceOptIn: z.boolean() })).max(6).optional(),
  archived: z.boolean().optional(),
});

export const PATCH = authed<{ id: string }>({ permission: "leads:write" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    const [c] = await tx`select 1 from contacts where id = ${p.id} and organization_id = ${ctx.orgId}`;
    if (!c) throw notFound("Contact");
    const phone = b.phone === undefined ? undefined : b.phone ? normalizePhone(b.phone) : null;
    const email = b.email === undefined ? undefined : b.email ? normalizeEmail(b.email) : null;
    if (b.phone && !phone) throw new AppError("VALIDATION_FAILED", "Invalid phone number.");
    if (b.email && !email) throw new AppError("VALIDATION_FAILED", "Invalid email address.");
    await tx`update contacts set
      full_name = coalesce(${b.fullName ?? null}, full_name),
      phone_e164 = case when ${phone !== undefined} then ${phone ?? null} else phone_e164 end,
      email = case when ${email !== undefined} then ${email ?? null} else email end,
      preferred_language = coalesce(${b.preferredLanguage ?? null}, preferred_language),
      archived_at = case when ${b.archived ?? null}::boolean is null then archived_at when ${b.archived ?? false} then now() else null end
      where id = ${p.id}`;
    for (const pref of b.preferences ?? []) {
      const [prev] = await tx<{ marketing_opt_in: boolean; service_messages_opt_in: boolean }[]>`select marketing_opt_in, service_messages_opt_in from contact_preferences where contact_id = ${p.id} and channel = ${pref.channel}`;
      if (!pref.marketingOptIn && !pref.serviceOptIn && (prev?.marketing_opt_in || prev?.service_messages_opt_in)) {
        await recordOptOut(tx, ctx.orgId, p.id, pref.channel as "WHATSAPP", "staff", ctx.userId, ctx.correlationId);
        continue;
      }
      await tx`insert into contact_preferences (organization_id, contact_id, channel, marketing_opt_in, service_messages_opt_in, opted_out_at)
        values (${ctx.orgId}, ${p.id}, ${pref.channel}, ${pref.marketingOptIn}, ${pref.serviceOptIn}, null)
        on conflict (contact_id, channel) do update set marketing_opt_in = excluded.marketing_opt_in, service_messages_opt_in = excluded.service_messages_opt_in,
          opted_out_at = case when excluded.marketing_opt_in or excluded.service_messages_opt_in then null else contact_preferences.opted_out_at end`;
      if (prev?.marketing_opt_in !== pref.marketingOptIn) {
        await tx`insert into consent_events (organization_id, contact_id, channel, event_type, source, recorded_by)
          values (${ctx.orgId}, ${p.id}, ${pref.channel}, ${pref.marketingOptIn ? "OPT_IN" : "OPT_OUT"}, 'staff', ${ctx.userId})`;
      }
    }
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "contact.updated", "contact", p.id, { fields: Object.keys(b) }, ctx.correlationId);
  });
  return ok({ updated: true });
});
