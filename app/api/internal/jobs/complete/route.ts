import { z } from "zod";
import { publicHandler, ok } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { verifyMachineRequest } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { withService } from "@/lib/db";
import { completeJob, failJob, type JobRow } from "@/features/automations/jobs";
import { recordExecution } from "@/features/automations/executions";

const schema = z.object({
  jobId: z.string().uuid(), workerId: z.string().regex(/^[A-Za-z0-9_.:-]{3,64}$/), status: z.enum(["SUCCEEDED", "FAILED"]),
  errorCode: z.string().max(64).optional(), retryable: z.boolean().default(true),
  steps: z.array(z.object({ step: z.string().max(64), status: z.string().max(32), detail: z.string().max(200).optional() })).max(30).default([]),
});

/** External executor reports a job result; the lease owner check prevents stale/duplicate completion. */
export const POST = publicHandler(async (req) => {
  const raw = await req.text();
  verifyMachineRequest(req, raw, env().INTERNAL_API_SECRET);
  const parsed = schema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid completion request.");
  const b = parsed.data;
  const result = await withService(async (tx) => {
    const [job] = await tx<JobRow[]>`select * from jobs where id = ${b.jobId} and executor = 'N8N'`;
    if (!job) throw new AppError("NOT_FOUND", "Job not found.");
    if (b.status === "SUCCEEDED") return (await completeJob(tx, job.id, b.workerId)) ? { job, state: "SUCCEEDED" } : { job, state: "STALE" };
    return { job, state: await failJob(tx, job, b.workerId, b.errorCode ?? "N8N_FAILURE", "Reported by n8n", b.retryable) };
  });
  if (result.state !== "STALE" && result.job.workflow_key) {
    await recordExecution({ orgId: result.job.organization_id, workflowKey: result.job.workflow_key, executor: "N8N", status: b.status, jobId: result.job.id, attempt: result.job.attempts, correlationId: result.job.correlation_id, startedAt: new Date(), steps: b.steps, errorCode: b.errorCode ?? null });
  }
  if (result.state === "STALE") throw new AppError("CONFLICT", "Lease expired or job not owned by this worker.");
  return ok({ state: result.state });
});
