import { z } from "zod";
import { publicHandler, ok } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { verifyMachineRequest } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { withService } from "@/lib/db";
import { recordExecution } from "@/features/automations/executions";

const schema = z.object({
  organizationId: z.string().uuid(),
  workflowKey: z.string().regex(/^wf\d{2}_[a-z0-9_]+$/),
  status: z.enum(["SUCCEEDED", "FAILED", "SKIPPED"]),
  correlationId: z.string().uuid().optional(),
  n8nExecutionId: z.string().max(64).optional(),
  steps: z.array(z.object({ step: z.string().max(64), status: z.string().max(32), detail: z.string().max(200).optional() })).max(30).default([]),
  errorCode: z.string().max(64).optional(),
});

/** n8n reports execution outcomes for workflows it executes (HMAC-signed with N8N_WEBHOOK_SECRET). */
export const POST = publicHandler(async (req) => {
  const raw = await req.text();
  if (raw.length > 32 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large.");
  verifyMachineRequest(req, raw, env().N8N_WEBHOOK_SECRET);
  const parsed = schema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid execution report.");
  const r = parsed.data;
  const [wf] = await withService((tx) => tx`select 1 from automation_workflows where organization_id = ${r.organizationId} and key = ${r.workflowKey}`);
  if (!wf) throw new AppError("NOT_FOUND", "Workflow not found for organization.");
  await recordExecution({ orgId: r.organizationId, workflowKey: r.workflowKey, executor: "N8N", status: r.status, correlationId: r.correlationId, startedAt: new Date(), steps: r.steps, errorCode: r.errorCode ?? null, input: { n8nExecutionId: r.n8nExecutionId ?? null } });
  return ok({ recorded: true });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
