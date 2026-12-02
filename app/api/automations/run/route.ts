import { authed, ok } from "@/lib/api/handler";
import { runScheduler } from "@/features/automations/worker";
import { writeAudit } from "@/features/audit/log";
import { withService } from "@/lib/db";

/**
 * Org-scoped manual scheduler tick (safe demo trigger when no external cron is
 * configured). Only processes the caller's organization's due jobs.
 */
export const POST = authed({ permission: "automations:retry", rateLimit: { limit: 10, windowSeconds: 60 } }, async (_req, ctx) => {
  const summary = await runScheduler({ orgId: ctx.orgId });
  await withService((tx) => writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "automation.manual_run", "organization", ctx.orgId, summary, ctx.correlationId));
  return ok(summary);
});
