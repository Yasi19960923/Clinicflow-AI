import { z } from "zod";
import { publicHandler, ok } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { verifyMachineRequest } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { withService } from "@/lib/db";
import { executeClaimedJob } from "@/features/automations/worker";
import type { JobRow } from "@/features/automations/jobs";

const schema = z.object({ jobId: z.string().uuid(), workerId: z.string().regex(/^[A-Za-z0-9_.:-]{3,64}$/) });

/**
 * n8n executor hook: run the ClinicFlow handler for a job that n8n claimed
 * (lease owner verified). Business rules and messaging policy stay in ClinicFlow;
 * n8n owns orchestration, scheduling and optional integration side-steps.
 */
export const POST = publicHandler(async (req) => {
  const raw = await req.text();
  verifyMachineRequest(req, raw, env().INTERNAL_API_SECRET);
  const parsed = schema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid execute request.");
  const [job] = await withService((tx) => tx<JobRow[]>`select * from jobs where id = ${parsed.data.jobId} and executor = 'N8N' and status = 'PROCESSING' and locked_by = ${parsed.data.workerId} and lease_expires_at > now()`);
  if (!job) throw new AppError("CONFLICT", "Job is not leased to this worker.");
  const outcome = await executeClaimedJob(job, parsed.data.workerId, "N8N");
  return ok({ outcome });
});
