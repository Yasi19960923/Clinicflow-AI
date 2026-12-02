import { z } from "zod";
import { publicHandler, ok } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { verifyMachineRequest } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { claimJobs } from "@/features/automations/jobs";

const schema = z.object({ workerId: z.string().regex(/^[A-Za-z0-9_.:-]{3,64}$/), limit: z.number().int().min(1).max(50).default(10), jobTypes: z.array(z.string().regex(/^[a-z_]+$/)).max(20).optional() });

/** n8n (or another external executor) claims N8N-executor jobs with a lease. */
export const POST = publicHandler(async (req) => {
  const raw = await req.text();
  verifyMachineRequest(req, raw, env().INTERNAL_API_SECRET);
  const parsed = schema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid claim request.");
  const jobs = await claimJobs({ executor: "N8N", workerId: parsed.data.workerId, limit: parsed.data.limit, jobTypes: parsed.data.jobTypes });
  // Minimal payloads only (ids + non-sensitive fields).
  return ok({ jobs: jobs.map((j) => ({ id: j.id, organizationId: j.organization_id, jobType: j.job_type, workflowKey: j.workflow_key, payload: j.payload, attempt: j.attempts, correlationId: j.correlation_id, leaseExpiresAt: j.lease_expires_at })) });
});
