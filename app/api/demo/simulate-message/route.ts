import { z } from "zod";
import { randomUUID } from "node:crypto";
import { authed, ok, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { isDemoMode } from "@/lib/env";
import { buildSimulatedPayload } from "@/integrations/whatsapp/webhook";
import { ingestWhatsAppPayload } from "@/features/integrations/whatsapp-ingest";
import { processInboundMessage } from "@/features/conversations/pipeline";
import { withService } from "@/lib/db";

const schema = z.object({
  channel: z.enum(["WHATSAPP", "EMAIL", "INSTAGRAM", "FACEBOOK"]),
  name: z.string().trim().min(1).max(80),
  identity: z.string().trim().min(3).max(120),
  text: z.string().trim().min(1).max(1000),
  duplicate: z.boolean().optional(),
  failSend: z.boolean().optional(),
});

/**
 * Simulator: builds a provider-shaped event and runs it through the SAME
 * parser + pipeline as live webhooks. Only allowed in demo mode or demo
 * sandboxes. Uses fictional identities; nothing is sent externally.
 */
export const POST = authed({ permission: "inbox:reply", rateLimit: { limit: 40, windowSeconds: 60 } }, async (req, ctx) => {
  if (!isDemoMode() && !ctx.org.isDemo) throw new AppError("FORBIDDEN", "The simulator is only available in demo mode.");
  const body = await readJson(req, schema, 8 * 1024);
  if (body.channel === "WHATSAPP") {
    const waId = body.identity.replace(/\D/g, "");
    if (!/^\d{8,15}$/.test(waId)) throw new AppError("VALIDATION_FAILED", "Enter a fictional phone number with 8–15 digits.");
    const externalId = `wamid.SIM${randomUUID().replaceAll("-", "")}`;
    const payload = buildSimulatedPayload({ phoneNumberId: "SIMULATOR", waId, name: body.name, text: body.text, externalId });
    const results = await ingestWhatsAppPayload(payload, { source: "SIMULATOR", orgIdOverride: ctx.orgId, simulateSendFailure: body.failSend, correlationId: ctx.correlationId });
    const dup = body.duplicate ? await ingestWhatsAppPayload(payload, { source: "SIMULATOR", orgIdOverride: ctx.orgId, correlationId: ctx.correlationId }) : null;
    return ok({ results, duplicateTest: dup ? { delivered: true, processedAgain: dup.some((r) => !("duplicate" in r && r.duplicate)) } : null });
  }
  const externalId = `${body.channel.toLowerCase()}-sim-${randomUUID()}`;
  await withService((tx) => tx`insert into webhook_events (organization_id, provider, event_kind, dedup_key, signature_valid, payload, status)
    values (${ctx.orgId}, 'SIMULATOR', ${body.channel.toLowerCase()}, ${externalId}, true, ${tx.json({ channel: body.channel })}, 'PROCESSED')`);
  const identity = body.channel === "EMAIL" ? { email: body.identity, name: body.name } : body.channel === "INSTAGRAM" ? { instagramId: body.identity.replace(/[^A-Za-z0-9_.]/g, ""), name: body.name } : { facebookPsid: body.identity.replace(/[^A-Za-z0-9_.]/g, ""), name: body.name };
  const r = await processInboundMessage({ orgId: ctx.orgId, channel: body.channel, identity, text: body.text, externalId, correlationId: ctx.correlationId, simulateSendFailure: body.failSend });
  return ok({ results: [r] });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
