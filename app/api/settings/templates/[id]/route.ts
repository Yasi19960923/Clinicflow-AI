import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ body: z.string().trim().min(5).max(1000), providerTemplateName: z.string().regex(/^[a-z0-9_]{1,512}$/).nullable(), providerApproved: z.boolean(), isActive: z.boolean() });

/** Template mapping. Marking a template Meta-approved is an explicit, audited staff assertion — never assumed. */
export const PATCH = authed<{ id: string }>({ permission: "settings:manage" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    const r = await tx`update communication_templates set body = ${b.body}, provider_template_name = ${b.providerTemplateName}, provider_approved = ${b.providerApproved && Boolean(b.providerTemplateName)}, is_active = ${b.isActive}
      where id = ${p.id} and organization_id = ${ctx.orgId} returning id`;
    if (!r.length) throw notFound("Template");
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "template.updated", "communication_template", p.id, { providerApproved: b.providerApproved }, ctx.correlationId);
  });
  return ok({ updated: true });
});
