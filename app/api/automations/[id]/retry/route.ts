import { authed, ok } from "@/lib/api/handler";
import { withService } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { retryJob } from "@/features/automations/jobs";
import { writeAudit } from "@/features/audit/log";
import { runDueJobs } from "@/features/automations/worker";

/** Authorized manual retry of a FAILED or DEAD_LETTER job (`id` = job id). Idempotency keys prevent duplicate sends. */
export const POST = authed<{ id: string }>({ permission: "automations:retry", rateLimit: { limit: 30, windowSeconds: 60 } }, async (_req, ctx, p) => {
  const done = await withService(async (tx) => {
    const ok = await retryJob(tx, ctx.orgId, p.id);
    if (ok) await writeAudit(tx, ctx.orgId, { userId: ctx.userId, type: "USER" }, "automation.job_retried", "job", p.id, {}, ctx.correlationId);
    return ok;
  });
  if (!done) throw new AppError("CONFLICT", "Only failed or dead-letter jobs in your organization can be retried.");
  const summary = await runDueJobs({ orgId: ctx.orgId, limit: 10 });
  return ok({ retried: true, summary });
});
