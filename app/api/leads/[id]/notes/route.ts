import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { notFound } from "@/lib/api/errors";

const schema = z.object({ body: z.string().trim().min(1).max(4000) });

export const POST = authed<{ id: string }>({ permission: "leads:write" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  const note = await withUser(ctx.userId, async (tx) => {
    const [l] = await tx`select 1 from leads where id = ${p.id} and organization_id = ${ctx.orgId}`;
    if (!l) throw notFound("Lead");
    const [n] = await tx`insert into lead_notes (organization_id, lead_id, author_id, body) values (${ctx.orgId}, ${p.id}, ${ctx.userId}, ${b.body}) returning id, created_at`;
    return n;
  });
  return ok(note, { status: 201 });
});
