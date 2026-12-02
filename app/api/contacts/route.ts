import { z } from "zod";
import { authed, ok, parseQuery } from "@/lib/api/handler";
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
