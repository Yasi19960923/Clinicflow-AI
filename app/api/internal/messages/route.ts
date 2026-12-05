import { z } from "zod";
import { publicHandler, ok } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { verifyMachineRequest } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { withService } from "@/lib/db";
import { isLiveAiOrganization } from "@/features/ai-agent/live-access";
import { processInboundMessage } from "@/features/conversations/pipeline";

const schema = z.object({
  organizationId: z.string().uuid(),
  channel: z.enum(["WHATSAPP", "EMAIL", "INSTAGRAM", "FACEBOOK", "WEBSITE"]),
  from: z.string().min(3).max(254),
  name: z.string().max(120).optional(),
  text: z.string().min(1).max(4000),
  externalId: z.string().min(3).max(300),
});

/**
 * Signed internal ingestion of an ALREADY-VERIFIED, normalized inbound message
 * (used by n8n Workflow 01 for channels n8n ingests). Runs the same pipeline.
 */
export const POST = publicHandler(async (req) => {
  const raw = await req.text();
  if (raw.length > 16 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large.");
  verifyMachineRequest(req, raw, env().INTERNAL_API_SECRET);
  const parsed = schema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid message event.");
  const m = parsed.data;
  const [org] = await withService((tx) => tx`select 1 from organizations where id = ${m.organizationId} and archived_at is null`);
  // Private live-AI showcases are never addressable by a body-supplied organization id (features/ai-agent/live-access.ts).
  if (!org || isLiveAiOrganization(m.organizationId)) throw new AppError("NOT_FOUND", "Organization not found.");
  const identity = m.channel === "WHATSAPP" ? { waId: m.from.replace(/\D/g, ""), name: m.name } : m.channel === "EMAIL" ? { email: m.from, name: m.name } : m.channel === "INSTAGRAM" ? { instagramId: m.from, name: m.name } : m.channel === "FACEBOOK" ? { facebookPsid: m.from, name: m.name } : { name: m.name };
  const r = await processInboundMessage({ orgId: m.organizationId, channel: m.channel, identity, text: m.text, externalId: m.externalId });
  return ok({ conversationId: r.conversationId, duplicate: r.duplicate, aiOutcome: r.agent?.outcome ?? (r.humanOwned ? "HUMAN_OWNED" : null) });
});
