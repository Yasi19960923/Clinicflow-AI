import { publicHandler, ok } from "@/lib/api/handler";
import { verifyBearer } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { runScheduler } from "@/features/automations/worker";
import { cleanupExpiredDemos } from "@/features/demo/session";

export const dynamic = "force-dynamic";

/** Scheduler tick: enqueue scheduled workflow scans, run due BUILT_IN jobs, clean up expired demos. */
async function tick(req: Parameters<typeof verifyBearer>[0]) {
  verifyBearer(req, env().CRON_SECRET);
  const summary = await runScheduler();
  const demosDeleted = await cleanupExpiredDemos();
  return ok({ ...summary, demosDeleted });
}

export const GET = publicHandler(async (req) => tick(req));
export const POST = publicHandler(async (req) => tick(req));

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 60;
