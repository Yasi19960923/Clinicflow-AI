import { z } from "zod";
import { authed, ok, parseQuery } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { getAvailableSlots } from "@/features/appointments/service";
import { formatSlotLocal } from "@/features/appointments/availability";

const q = z.object({ serviceId: z.string().uuid(), branchId: z.string().uuid(), providerId: z.string().uuid().optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.coerce.number().int().min(1).max(14).default(3), excludeAppointmentId: z.string().uuid().optional() });

export const GET = authed({ permission: "appointments:read", rateLimit: { limit: 120, windowSeconds: 60 } }, async (req, ctx) => {
  const p = parseQuery(req, q);
  const r = await withUser(ctx.userId, async (tx) => {
    const res = await getAvailableSlots(tx, ctx.orgId, { serviceId: p.serviceId, branchId: p.branchId, providerId: p.providerId, fromDate: p.date, days: p.days, staffBooking: true, excludeAppointmentId: p.excludeAppointmentId });
    const providers = await tx<{ id: string; display_name: string }[]>`select id, display_name from providers where organization_id = ${ctx.orgId}`;
    return { ...res, providers };
  });
  const names = new Map(r.providers.map((x) => [x.id, x.display_name]));
  return ok({ timezone: r.timezone, slots: r.slots.slice(0, 200).map((s) => ({ providerId: s.providerId, provider: names.get(s.providerId), startsAt: s.startsAt.toISOString(), label: formatSlotLocal(s.startsAt, r.timezone) })) });
});
