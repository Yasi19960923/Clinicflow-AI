import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const schema = z.object({ hours: z.array(z.object({ weekday: z.number().int().min(0).max(6), opens: hm.nullable(), closes: hm.nullable(), closed: z.boolean() })).length(7) });

export const PUT = authed<{ id: string }>({ permission: "settings:manage" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  for (const h of b.hours) if (!h.closed && (!h.opens || !h.closes || h.opens >= h.closes)) throw new AppError("VALIDATION_FAILED", "Opening time must be before closing time.");
  await withUser(ctx.userId, async (tx) => {
    const [br] = await tx`select 1 from branches where id = ${p.id} and organization_id = ${ctx.orgId}`;
    if (!br) throw new AppError("NOT_FOUND", "Branch not found.");
    await tx`delete from branch_operating_hours where branch_id = ${p.id} and organization_id = ${ctx.orgId}`;
    for (const h of b.hours) await tx`insert into branch_operating_hours (organization_id, branch_id, weekday, opens_at, closes_at, is_closed) values (${ctx.orgId}, ${p.id}, ${h.weekday}, ${h.closed ? null : h.opens}, ${h.closed ? null : h.closes}, ${h.closed})`;
  });
  return ok({ updated: true });
});
