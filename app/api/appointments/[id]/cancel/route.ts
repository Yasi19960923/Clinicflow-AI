import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { cancelAppointment } from "@/features/appointments/service";

const schema = z.object({ reason: z.string().trim().min(2).max(300) });

export const POST = authed<{ id: string }>({ permission: "appointments:write" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  return ok(await withUser(ctx.userId, (tx) => cancelAppointment(tx, ctx.orgId, p.id, b.reason, { userId: ctx.userId, source: "USER" }, ctx.correlationId)));
});
