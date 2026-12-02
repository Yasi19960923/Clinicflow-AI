import { z } from "zod";
import { authed, ok, parseQuery } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { listConversations } from "@/features/conversations/queries";

const q = z.object({ status: z.enum(["ALL", "OPEN", "WAITING_FOR_CUSTOMER", "HUMAN_HANDOVER", "ASSIGNED", "RESOLVED", "ARCHIVED"]).optional(), q: z.string().max(80).optional(), mine: z.enum(["1"]).optional() });

export const GET = authed({ permission: "inbox:read" }, async (req, ctx) => {
  const f = parseQuery(req, q);
  return ok(await withUser(ctx.userId, (tx) => listConversations(tx, ctx.orgId, { ...f, userId: ctx.userId })));
});
