import { z } from "zod";
import { authed, ok, parseQuery, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { bookAppointment } from "@/features/appointments/service";

const listQ = z.object({ from: z.string().datetime().optional(), to: z.string().datetime().optional(), status: z.string().max(30).optional(), branchId: z.string().uuid().optional(), providerId: z.string().uuid().optional() });

export const GET = authed({ permission: "appointments:read" }, async (req, ctx) => {
  const q = parseQuery(req, listQ);
  const from = q.from ? new Date(q.from) : new Date(Date.now() - 7 * 86_400_000);
  const to = q.to ? new Date(q.to) : new Date(Date.now() + 30 * 86_400_000);
  const rows = await withUser(ctx.userId, (tx) => tx`
    select a.id, a.reference, a.starts_at, a.ends_at, a.status, a.source_channel, c.full_name as contact, s.name as service, b.name as branch, p.display_name as provider, p.color
    from appointments a join contacts c on c.id = a.contact_id join services s on s.id = a.service_id join branches b on b.id = a.branch_id join providers p on p.id = a.provider_id
    where a.organization_id = ${ctx.orgId} and a.starts_at between ${from} and ${to}
      and (${q.status ?? null}::text is null or a.status = ${q.status ?? null}) and (${q.branchId ?? null}::uuid is null or a.branch_id = ${q.branchId ?? null}::uuid)
      and (${q.providerId ?? null}::uuid is null or a.provider_id = ${q.providerId ?? null}::uuid)
    order by a.starts_at limit 500`);
  return ok(rows);
});

const createSchema = z.object({
  contactId: z.string().uuid(), leadId: z.string().uuid().nullable().optional(), serviceId: z.string().uuid(), branchId: z.string().uuid(),
  providerId: z.string().uuid().nullable().optional(), startsAt: z.string().datetime(), status: z.enum(["REQUESTED", "CONFIRMED"]).default("CONFIRMED"),
  adminNotes: z.string().trim().max(1000).nullable().optional(), idempotencyKey: z.string().min(8).max(100).optional(),
});

export const POST = authed({ permission: "appointments:write" }, async (req, ctx) => {
  const b = await readJson(req, createSchema);
  const appt = await withUser(ctx.userId, async (tx) => {
    let leadId = b.leadId ?? null;
    if (!leadId) {
      const [l] = await tx<{ id: string }[]>`select id from leads where contact_id = ${b.contactId} and organization_id = ${ctx.orgId} and archived_at is null and stage not in ('CONVERTED','LOST') order by created_at desc limit 1`;
      leadId = l?.id ?? null;
    }
    return bookAppointment(tx, ctx.orgId, { ...b, leadId, startsAt: new Date(b.startsAt), sourceChannel: "MANUAL", correlationId: ctx.correlationId, idempotencyKey: b.idempotencyKey ?? null }, { userId: ctx.userId, source: "USER" });
  });
  return ok(appt, { status: appt.duplicate ? 200 : 201 });
});
