import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { verifyChallenge, verifySignature } from "@/integrations/whatsapp/webhook";
import { withService } from "@/lib/db";
import { processInboundMessage } from "@/features/conversations/pipeline";
import { log } from "@/lib/observability/logger";

const messengerSchema = z.object({
  object: z.enum(["page", "instagram"]),
  entry: z.array(z.object({
    id: z.string(),
    messaging: z.array(z.object({
      sender: z.object({ id: z.string().max(64) }),
      recipient: z.object({ id: z.string().max(64) }),
      timestamp: z.number(),
      message: z.object({ mid: z.string().max(300), text: z.string().max(2000).optional(), is_echo: z.boolean().optional() }).optional(),
    })).max(50).optional(),
  })).max(50),
});

export async function GET(req: NextRequest) {
  const challenge = verifyChallenge(req.nextUrl.searchParams, env().WHATSAPP_VERIFY_TOKEN);
  return challenge ? new NextResponse(challenge) : new NextResponse("Forbidden", { status: 403 });
}

/**
 * Facebook Messenger / Instagram messaging webhook (Meta-signed). Live use
 * requires an approved Meta app and page subscriptions — NOT live-tested.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > 256 * 1024) return new NextResponse("Payload Too Large", { status: 413 });
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), env().SOCIAL_APP_SECRET)) return new NextResponse("Invalid signature", { status: 401 });
  const parsed = messengerSchema.safeParse(JSON.parse(raw || "{}"));
  if (!parsed.success) return NextResponse.json({ received: true, ignored: true });
  const channel = parsed.data.object === "instagram" ? "INSTAGRAM" : "FACEBOOK";
  for (const entry of parsed.data.entry) {
    for (const m of entry.messaging ?? []) {
      if (!m.message?.text || m.message.is_echo) continue;
      const [conn] = await withService((tx) => tx<{ organization_id: string }[]>`
        select organization_id from integration_connections where provider = ${channel} and external_account_id = ${m.recipient.id} and mode = 'LIVE'`);
      if (!conn) { log.warn("social.unmapped_recipient", { channel }); continue; }
      const fresh = await withService((tx) => tx`insert into webhook_events (organization_id, provider, event_kind, dedup_key, signature_valid, payload)
        values (${conn.organization_id}, ${channel}, 'message', ${m.message!.mid}, true, ${tx.json({ ts: m.timestamp })}) on conflict do nothing returning id`);
      if (fresh.length === 0) continue;
      await processInboundMessage({ orgId: conn.organization_id, channel, identity: channel === "INSTAGRAM" ? { instagramId: m.sender.id } : { facebookPsid: m.sender.id }, text: m.message.text, externalId: m.message.mid });
    }
  }
  return NextResponse.json({ received: true });
}

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
