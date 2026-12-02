/**
 * WhatsApp Cloud API webhook verification and parsing (pure, testable).
 * Contract: Meta Graph API webhooks for the `whatsapp_business_account` object.
 *  - GET  verification: hub.mode=subscribe, hub.verify_token, hub.challenge
 *  - POST notifications signed with X-Hub-Signature-256: "sha256=" + HMAC-SHA256(raw body, app secret)
 */
import { z } from "zod";
import { hmacSha256Hex, safeEqual } from "@/lib/security/crypto";

export function verifyChallenge(params: URLSearchParams, verifyToken: string | undefined): string | null {
  if (!verifyToken) return null;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token") ?? "";
  const challenge = params.get("hub.challenge");
  if (mode !== "subscribe" || !challenge) return null;
  if (!safeEqual(token, verifyToken)) return null;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(challenge)) return null;
  return challenge;
}

export function verifySignature(rawBody: string | Buffer, signatureHeader: string | null, appSecret: string | undefined): boolean {
  if (!appSecret || !signatureHeader) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const expected = hmacSha256Hex(appSecret, rawBody);
  return safeEqual(expected, match[1]!.toLowerCase());
}

export function signPayload(rawBody: string, appSecret: string): string {
  return `sha256=${hmacSha256Hex(appSecret, rawBody)}`;
}

const textMessage = z.object({
  from: z.string().regex(/^\d{6,15}$/),
  id: z.string().min(1).max(200),
  timestamp: z.string().regex(/^\d+$/),
  type: z.string(),
  text: z.object({ body: z.string().max(4096) }).optional(),
  button: z.object({ text: z.string().max(256) }).optional(),
  interactive: z.unknown().optional(),
});

const status = z.object({
  id: z.string().min(1).max(200),
  status: z.enum(["sent", "delivered", "read", "failed"]),
  timestamp: z.string().regex(/^\d+$/),
  recipient_id: z.string().optional(),
  errors: z.array(z.object({ code: z.number(), title: z.string().optional() })).optional(),
});

export const whatsappWebhookSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    id: z.string(),
    changes: z.array(z.object({
      field: z.string(),
      value: z.object({
        messaging_product: z.literal("whatsapp").optional(),
        metadata: z.object({ display_phone_number: z.string().optional(), phone_number_id: z.string() }),
        contacts: z.array(z.object({ profile: z.object({ name: z.string().max(120) }).optional(), wa_id: z.string() })).optional(),
        messages: z.array(textMessage).optional(),
        statuses: z.array(status).optional(),
      }),
    })).max(50),
  })).max(50),
});

export type InboundWhatsAppMessage = { phoneNumberId: string; waId: string; profileName: string | null; externalId: string; timestamp: Date; text: string | null; type: string };
export type WhatsAppStatusEvent = { phoneNumberId: string; externalId: string; status: "SENT" | "DELIVERED" | "READ" | "FAILED"; timestamp: Date; errorCode: string | null };

export function parseIncomingWebhook(payload: unknown): { messages: InboundWhatsAppMessage[]; statuses: WhatsAppStatusEvent[] } {
  const parsed = whatsappWebhookSchema.parse(payload);
  const messages: InboundWhatsAppMessage[] = [];
  const statuses: WhatsAppStatusEvent[] = [];
  for (const entry of parsed.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const v = change.value;
      for (const m of v.messages ?? []) {
        const contact = v.contacts?.find((c) => c.wa_id === m.from);
        messages.push({
          phoneNumberId: v.metadata.phone_number_id, waId: m.from, profileName: contact?.profile?.name ?? null, externalId: m.id,
          timestamp: new Date(Number(m.timestamp) * 1000), text: m.text?.body ?? m.button?.text ?? null, type: m.type,
        });
      }
      for (const s of v.statuses ?? []) {
        statuses.push({
          phoneNumberId: v.metadata.phone_number_id, externalId: s.id, status: s.status.toUpperCase() as WhatsAppStatusEvent["status"],
          timestamp: new Date(Number(s.timestamp) * 1000), errorCode: s.errors?.[0] ? String(s.errors[0].code) : null,
        });
      }
    }
  }
  return { messages, statuses };
}

/** Build a Meta-shaped payload (used by the simulator so it exercises the same parser). */
export function buildSimulatedPayload(args: { phoneNumberId: string; waId: string; name: string; text: string; externalId: string; timestamp?: Date }) {
  return {
    object: "whatsapp_business_account" as const,
    entry: [{
      id: "SIMULATED_WABA",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp" as const,
          metadata: { display_phone_number: "000000000", phone_number_id: args.phoneNumberId },
          contacts: [{ profile: { name: args.name }, wa_id: args.waId }],
          messages: [{ from: args.waId, id: args.externalId, timestamp: String(Math.floor((args.timestamp ?? new Date()).getTime() / 1000)), type: "text", text: { body: args.text } }],
        },
      }],
    }],
  };
}
