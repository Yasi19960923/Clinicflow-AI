import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { setAppointmentStatus } from "@/features/appointments/service";

const schema = z.object({ status: z.enum(["PENDING_CONFIRMATION", "CONFIRMED", "CHECKED_IN", "COMPLETED", "NO_SHOW"]) });

export const POST = authed<{ id: string }>({ permission: "appointments:write" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  return ok(await withUser(ctx.userId, (tx) => setAppointmentStatus(tx, ctx.orgId, p.id, b.status, { userId: ctx.userId, source: "USER" }, ctx.correlationId)));
});
