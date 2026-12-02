import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  defaultLocale: z.enum(["en", "ar"]),
  booking: z.object({ minNoticeMinutes: z.number().int().min(0).max(10080), maxHorizonDays: z.number().int().min(1).max(365), slotIntervalMinutes: z.number().int().refine((v) => [5, 10, 15, 20, 30, 60].includes(v)) }),
  followUp: z.object({ delaysHours: z.array(z.number().int().min(1).max(720)).min(1).max(5), maxSteps: z.number().int().min(1).max(5) }),
  reminders: z.object({ offsetsHours: z.array(z.number().int().min(1).max(168)).min(1).max(3) }),
});

export const PATCH = authed({ permission: "settings:manage" }, async (req, ctx) => {
  const b = await readJson(req, schema);
  await withUser(ctx.userId, async (tx) => {
    await tx`update organizations set name = ${b.name}, default_locale = ${b.defaultLocale},
      settings = settings || ${tx.json({ booking: b.booking, followUp: b.followUp, reminders: b.reminders })} where id = ${ctx.orgId}`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "organization.settings_updated", "organization", ctx.orgId, { keys: Object.keys(b) }, ctx.correlationId);
  });
  return ok({ updated: true });
});
