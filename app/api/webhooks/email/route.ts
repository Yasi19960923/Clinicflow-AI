import { z } from "zod";
import { publicHandler, ok } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { verifyMachineRequest } from "@/lib/security/machine-auth";
import { env } from "@/lib/env";
import { withService } from "@/lib/db";
import { processInboundMessage } from "@/features/conversations/pipeline";

const schema = z.object({
  messageId: z.string().min(3).max(300),
  from: z.string().email().max(254),
  fromName: z.string().max(120).optional(),
  to: z.string().email().max(254),
  subject: z.string().max(300).optional(),
  text: z.string().min(1).max(20_000),
  event: z.enum(["inbound", "bounce", "unsubscribe"]).default("inbound"),
});

/**
 * Provider-independent inbound email webhook. Expects a normalized JSON payload
 * signed with EMAIL_WEBHOOK_SECRET (an adapter/n8n step converts provider
 * payloads). The tenant is resolved from the configured inbound address.
 */
export const POST = publicHandler(async (req) => {
  const raw = await req.text();
  if (raw.length > 64 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large.");
  verifyMachineRequest(req, raw, env().EMAIL_WEBHOOK_SECRET);
  const parsed = schema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid email event.");
  const e = parsed.data;
  const [conn] = await withService((tx) => tx<{ organization_id: string }[]>`
    select organization_id from integration_connections where provider = 'EMAIL' and lower(config->>'inboundAddress') = ${e.to.toLowerCase()}`);
  if (!conn) return ok({ ignored: true, reason: "UNMAPPED_ADDRESS" });
  const fresh = await withService((tx) => tx`insert into webhook_events (organization_id, provider, event_kind, dedup_key, signature_valid, payload)
    values (${conn.organization_id}, 'EMAIL', ${e.event}, ${e.messageId}, true, ${tx.json({ event: e.event })}) on conflict do nothing returning id`);
  if (fresh.length === 0) return ok({ duplicate: true });
  if (e.event === "unsubscribe") {
    const { recordOptOut } = await import("@/features/conversations/pipeline");
    await withService(async (tx) => {
      const [c] = await tx<{ id: string }[]>`select id from contacts where organization_id = ${conn.organization_id} and lower(email) = ${e.from.toLowerCase()} limit 1`;
      if (c) await recordOptOut(tx, conn.organization_id, c.id, "EMAIL", "email_unsubscribe");
    });
    return ok({ processed: "unsubscribe" });
  }
  if (e.event === "bounce") return ok({ processed: "bounce" });
  const body = `${e.subject ? `Subject: ${e.subject}\n` : ""}${e.text}`.slice(0, 4000);
  const r = await processInboundMessage({ orgId: conn.organization_id, channel: "EMAIL", identity: { email: e.from, name: e.fromName ?? e.from.split("@")[0] }, text: body, externalId: e.messageId });
  return ok({ conversationId: r.conversationId, duplicate: r.duplicate });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
