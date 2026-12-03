import { z } from "zod";
import { publicHandler, ok, readJson, ipHash } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { withService } from "@/lib/db";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { assertWidgetOrigin, resolveWidgetSession, WIDGET_MAX_MESSAGES } from "@/features/conversations/widget";
import { processInboundMessage } from "@/features/conversations/pipeline";

const schema = z.object({ text: z.string().trim().min(1).max(1000), utm: z.object({ source: z.string().max(60).optional(), medium: z.string().max(60).optional(), campaign: z.string().max(80).optional() }).optional() });

/** Website chat message. The session can only ever access its own contact and conversation. */
export const POST = publicHandler(async (req) => {
  assertWidgetOrigin(req);
  const s = await resolveWidgetSession(req);
  await enforceRateLimit(`widget-msg:${s.id}`, 12, 60);
  await enforceRateLimit(`widget-ip:${ipHash(req)}`, 60, 300);
  if (s.message_count >= WIDGET_MAX_MESSAGES) throw new AppError("RATE_LIMITED", "Message limit reached for this chat. Please contact the clinic directly.");
  const b = await readJson(req, schema, 4096);
  const r = await processInboundMessage({
    orgId: s.organization_id, channel: "WEBSITE", identity: s.contact_id ? { contactId: s.contact_id } : { name: "Website visitor" }, text: b.text,
    externalId: `web-${s.id}-${s.message_count + 1}`, utm: b.utm ? { source: b.utm.source ?? null, medium: b.utm.medium ?? null, campaign: b.utm.campaign ?? null } : undefined,
  });
  await withService((tx) => tx`update widget_sessions set message_count = message_count + 1, contact_id = coalesce(contact_id, ${r.contactId}), conversation_id = ${r.conversationId} where id = ${s.id}`);
  return ok({ reply: r.agent?.decision.reply ?? null, humanOwned: r.humanOwned, handover: r.agent?.decision.requires_human ?? false, booked: r.agent?.executed?.reference ?? null });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
