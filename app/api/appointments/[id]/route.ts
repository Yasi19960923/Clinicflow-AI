import { authed, ok } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";

export const GET = authed<{ id: string }>({ permission: "appointments:read" }, async (_req, ctx, p) => {
  const [a] = await withUser(ctx.userId, (tx) => tx`select a.*, c.full_name as contact, s.name as service, b.name as branch, pr.display_name as provider
    from appointments a join contacts c on c.id = a.contact_id join services s on s.id = a.service_id join branches b on b.id = a.branch_id join providers pr on pr.id = a.provider_id
    where a.id = ${p.id} and a.organization_id = ${ctx.orgId}`);
  if (!a) throw notFound("Appointment");
  return ok(a);
});
