import { z } from "zod";
import { publicHandler, ok } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { verifyMachineRequest } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { withService } from "@/lib/db";
import { isLiveAiOrganization } from "@/features/ai-agent/live-access";
import { emitEvent } from "@/features/automations/outbox";

const schema = z.object({
  organizationId: z.string().uuid(),
  type: z.enum(["lead.updated", "lead.qualified", "automation.failed", "knowledge.published"]),
  aggregateType: z.enum(["lead", "contact", "appointment", "knowledge_document", "job"]),
  aggregateId: z.string().uuid(),
  idempotencyKey: z.string().min(8).max(200),
  payload: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).default({}),
});

/** Machine-authenticated event ingestion (e.g. from n8n). Narrow allowlist of event types. */
export const POST = publicHandler(async (req) => {
  const raw = await req.text();
  if (raw.length > 16 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large.");
  verifyMachineRequest(req, raw, env().INTERNAL_API_SECRET);
  const parsed = schema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid event.");
  const e = parsed.data;
  const id = await withService(async (tx) => {
    const [org] = await tx`select 1 from organizations where id = ${e.organizationId} and archived_at is null`;
    // Private live-AI showcases are never addressable by a body-supplied organization id (features/ai-agent/live-access.ts).
    if (!org || isLiveAiOrganization(e.organizationId)) throw new AppError("NOT_FOUND", "Organization not found.");
    return emitEvent(tx, { orgId: e.organizationId, type: e.type, aggregateType: e.aggregateType, aggregateId: e.aggregateId, payload: { ...e.payload, [`${e.aggregateType}Id`]: e.aggregateId, documentId: e.aggregateType === "knowledge_document" ? e.aggregateId : undefined }, idempotencyKey: e.idempotencyKey });
  });
  return ok({ eventId: id, duplicate: id === null }, { status: id ? 201 : 200 });
});
