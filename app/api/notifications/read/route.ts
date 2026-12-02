import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";

const schema = z.object({ all: z.boolean().optional(), ids: z.array(z.string().uuid()).max(100).optional() });

export const POST = authed({}, async (req, ctx) => {
  const body = await readJson(req, schema);
  await withUser(ctx.userId, (tx) => tx`
    insert into notification_reads (notification_id, user_id, organization_id)
    select n.id, ${ctx.userId}, ${ctx.orgId} from notifications n
    where n.organization_id = ${ctx.orgId} and (${body.all ?? false} or n.id = any (${body.ids ?? []}::uuid[]))
    on conflict do nothing`);
  return ok({ updated: true });
});
