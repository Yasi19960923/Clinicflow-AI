import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { writeAudit } from "@/features/audit/log";
import { serviceSchema, slugify, toFils } from "@/features/services/schemas";

export const GET = authed({}, async (_req, ctx) => ok(await withUser(ctx.userId, (tx) => tx`select * from services where organization_id = ${ctx.orgId} order by category, name`)));

export const POST = authed({ permission: "services:manage" }, async (req, ctx) => {
  const b = await readJson(req, serviceSchema);
  const svc = await withUser(ctx.userId, async (tx) => {
    const [s] = await tx<{ id: string }[]>`insert into services (organization_id, name, name_ar, slug, description, category, duration_minutes, buffer_minutes, price_min_fils, price_max_fils, price_is_approved, requires_consultation, is_active, is_published)
      values (${ctx.orgId}, ${b.name}, ${b.nameAr ?? null}, ${`${slugify(b.name)}-${Date.now().toString(36).slice(-4)}`}, ${b.description}, ${b.category}, ${b.durationMinutes}, ${b.bufferMinutes}, ${toFils(b.priceMinAed)}, ${toFils(b.priceMaxAed)}, ${b.priceApproved}, ${b.requiresConsultation}, ${b.isActive}, ${b.isPublished}) returning id`;
    for (const br of b.branchIds) await tx`insert into service_branches (organization_id, service_id, branch_id) values (${ctx.orgId}, ${s!.id}, ${br})`;
    for (const p of b.providerIds) await tx`insert into provider_services (organization_id, provider_id, service_id) values (${ctx.orgId}, ${p}, ${s!.id})`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "service.created", "service", s!.id, { published: b.isPublished }, ctx.correlationId);
    return s;
  });
  return ok(svc, { status: 201 });
});
