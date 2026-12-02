import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";
import { serviceSchema, toFils } from "@/features/services/schemas";

export const PATCH = authed<{ id: string }>({ permission: "services:manage" }, async (req, ctx, p) => {
  const b = await readJson(req, serviceSchema);
  await withUser(ctx.userId, async (tx) => {
    const r = await tx`update services set name = ${b.name}, name_ar = ${b.nameAr ?? null}, description = ${b.description}, category = ${b.category}, duration_minutes = ${b.durationMinutes},
      buffer_minutes = ${b.bufferMinutes}, price_min_fils = ${toFils(b.priceMinAed)}, price_max_fils = ${toFils(b.priceMaxAed)}, price_is_approved = ${b.priceApproved},
      requires_consultation = ${b.requiresConsultation}, is_active = ${b.isActive}, is_published = ${b.isPublished} where id = ${p.id} and organization_id = ${ctx.orgId} returning id`;
    if (r.length === 0) throw notFound("Service");
    await tx`delete from service_branches where service_id = ${p.id}`;
    for (const br of b.branchIds) await tx`insert into service_branches (organization_id, service_id, branch_id) values (${ctx.orgId}, ${p.id}, ${br})`;
    await tx`delete from provider_services where service_id = ${p.id}`;
    for (const pr of b.providerIds) await tx`insert into provider_services (organization_id, provider_id, service_id) values (${ctx.orgId}, ${pr}, ${p.id})`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "service.updated", "service", p.id, { published: b.isPublished, priceApproved: b.priceApproved }, ctx.correlationId);
  });
  return ok({ updated: true });
});
