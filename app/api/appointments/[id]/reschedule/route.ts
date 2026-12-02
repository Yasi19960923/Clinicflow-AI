import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { rescheduleAppointment } from "@/features/appointments/service";

const schema = z.object({ startsAt: z.string().datetime(), providerId: z.string().uuid().nullable().optional(), expectedVersion: z.number().int().optional() });

export const POST = authed<{ id: string }>({ permission: "appointments:write" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  const r = await withUser(ctx.userId, (tx) => rescheduleAppointment(tx, ctx.orgId, p.id, { startsAt: new Date(b.startsAt), providerId: b.providerId, expectedVersion: b.expectedVersion, correlationId: ctx.correlationId }, { userId: ctx.userId, source: "USER" }));
  return ok(r);
});
