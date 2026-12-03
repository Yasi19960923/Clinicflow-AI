import { z } from "zod";
import { cookies } from "next/headers";
import { publicHandler, ok, readJson, assertSameOrigin } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { getSessionUser, ORG_COOKIE } from "@/lib/auth/session";
import { withService } from "@/lib/db";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { WORKFLOW_DEFINITIONS, TEMPLATE_SEEDS } from "@/features/demo/seed-content";
import { slugify } from "@/features/services/schemas";
import { writeAudit } from "@/features/audit/log";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const schema = z.object({
  clinicType: z.enum(["AESTHETIC", "DERMATOLOGY", "DENTAL", "MEDICAL_CENTER", "MULTI"]),
  organizationName: z.string().trim().min(2).max(120),
  branch: z.object({ name: z.string().trim().min(2).max(120), city: z.string().trim().min(2).max(60), address: z.string().trim().max(200).optional(), phone: z.string().trim().max(30).optional() }),
  hours: z.array(z.object({ weekday: z.number().int().min(0).max(6), opens: hm.nullable(), closes: hm.nullable(), closed: z.boolean() })).length(7),
  services: z.array(z.object({ name: z.string().trim().min(2).max(120), category: z.enum(["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"]), durationMinutes: z.number().int().min(5).max(480), priceAed: z.number().min(0).max(100000).nullable() })).min(1).max(20),
  provider: z.object({ name: z.string().trim().min(2).max(120), title: z.string().trim().min(2).max(80) }),
  aiEnabled: z.boolean(),
  defaultLanguage: z.enum(["en", "ar"]),
});

/**
 * Onboarding: creates the organization with the caller as OWNER. This is a
 * privileged bootstrap (no membership exists yet), so it runs with the
 * service role after verifying the session; all rows are scoped to the new org.
 */
export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in first.");
  await enforceRateLimit(`onboarding:${user.userId}`, 3, 3600);
  const b = await readJson(req, schema, 32 * 1024);
  const orgId = await withService(async (tx) => {
    // Public demo visitors stay inside their expiring sandbox: they cannot create permanent organizations.
    const [demo] = await tx`select 1 from demo_sessions where user_id = ${user.userId} limit 1`;
    if (demo) throw new AppError("FORBIDDEN", "Demo visitors cannot create organizations. Register an account instead.");
    const [existing] = await tx<{ n: number }[]>`select count(*)::int as n from organization_memberships where user_id = ${user.userId} and role = 'OWNER'`;
    if ((existing?.n ?? 0) >= 3) throw new AppError("FORBIDDEN", "Organization limit reached for this account.");
    const [o] = await tx<{ id: string }[]>`insert into organizations (name, slug, default_locale, onboarding_completed_at, settings)
      values (${b.organizationName}, ${`${slugify(b.organizationName).slice(0, 40)}-${user.userId.slice(0, 6)}`}, ${b.defaultLanguage}, now(),
        ${tx.json({ booking: { minNoticeMinutes: 120, maxHorizonDays: 60, slotIntervalMinutes: 15 }, followUp: { delaysHours: [24, 72, 168], maxSteps: 3 }, reminders: { offsetsHours: [24, 2] }, clinicType: b.clinicType })}) returning id`;
    const orgId = o!.id;
    await tx`insert into organization_memberships (organization_id, user_id, role) values (${orgId}, ${user.userId}, 'OWNER')`;
    const [br] = await tx<{ id: string }[]>`insert into branches (organization_id, name, city, address, phone) values (${orgId}, ${b.branch.name}, ${b.branch.city}, ${b.branch.address ?? null}, ${b.branch.phone ?? null}) returning id`;
    for (const h of b.hours) await tx`insert into branch_operating_hours (organization_id, branch_id, weekday, opens_at, closes_at, is_closed) values (${orgId}, ${br!.id}, ${h.weekday}, ${h.closed ? null : h.opens}, ${h.closed ? null : h.closes}, ${h.closed})`;
    const [pr] = await tx<{ id: string }[]>`insert into providers (organization_id, display_name, title, primary_branch_id) values (${orgId}, ${b.provider.name}, ${b.provider.title}, ${br!.id}) returning id`;
    for (const h of b.hours.filter((x) => !x.closed)) await tx`insert into provider_availability (organization_id, provider_id, branch_id, weekday, starts_at, ends_at) values (${orgId}, ${pr!.id}, ${br!.id}, ${h.weekday}, ${h.opens}, ${h.closes})`;
    for (const [i, s] of b.services.entries()) {
      const [sv] = await tx<{ id: string }[]>`insert into services (organization_id, name, slug, category, duration_minutes, price_min_fils, price_max_fils, price_is_approved, is_published)
        values (${orgId}, ${s.name}, ${`${slugify(s.name)}-${i}`}, ${s.category}, ${s.durationMinutes}, ${s.priceAed == null ? null : Math.round(s.priceAed * 100)}, ${s.priceAed == null ? null : Math.round(s.priceAed * 100)}, false, false) returning id`;
      await tx`insert into service_branches (organization_id, service_id, branch_id) values (${orgId}, ${sv!.id}, ${br!.id})`;
      await tx`insert into provider_services (organization_id, provider_id, service_id) values (${orgId}, ${pr!.id}, ${sv!.id})`;
    }
    for (const t of TEMPLATE_SEEDS) for (const lang of ["en", "ar"] as const) await tx`insert into communication_templates (organization_id, key, purpose, channel, language, body) values (${orgId}, ${t.key}, ${t.purpose}, 'ANY', ${lang}, ${lang === "en" ? t.en : t.ar})`;
    for (const w of WORKFLOW_DEFINITIONS) await tx`insert into automation_workflows (organization_id, key, name, description, trigger_description, trigger_event_types, schedule_description, n8n_workflow_file) values (${orgId}, ${w.key}, ${w.name}, ${w.description}, ${w.trigger}, ${w.events}, ${w.schedule ?? null}, ${`n8n/workflows/${w.file}`})`;
    await tx`insert into ai_configurations (organization_id, ai_enabled, default_language) values (${orgId}, ${b.aiEnabled}, ${b.defaultLanguage})`;
    await tx`insert into retention_policies (organization_id) values (${orgId})`;
    for (const p of ["WHATSAPP", "EMAIL", "INSTAGRAM", "FACEBOOK", "GOOGLE_CALENDAR", "EXTERNAL_CRM", "N8N", "OPENAI"]) await tx`insert into integration_connections (organization_id, provider, status) values (${orgId}, ${p}, 'NOT_CONFIGURED')`;
    await writeAudit(tx, orgId, { userId: user.userId, type: "USER" }, "organization.created", "organization", orgId, { services: b.services.length });
    return orgId;
  });
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
  return ok({ redirect: "/dashboard", note: "Services were created as unpublished drafts with unapproved prices — review them before the AI uses them." }, { status: 201 });
});
