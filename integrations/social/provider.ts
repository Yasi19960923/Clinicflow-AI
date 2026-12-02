/**
 * Instagram / Facebook Messenger adapter contract. Live messaging requires an
 * approved Meta app (instagram_manage_messages / pages_messaging), webhook
 * subscriptions and messaging-policy compliance — none of which exist for this
 * portfolio build, so only the simulated provider is wired up.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { IntegrationHealth, SendResult } from "@/integrations/types";

export type SocialPlatform = "INSTAGRAM" | "FACEBOOK";

export interface SocialMessagingProvider {
  readonly mode: "MOCK" | "LIVE";
  sendReply(platform: SocialPlatform, recipientId: string, text: string): Promise<SendResult>;
  getIntegrationHealth(platform: SocialPlatform): Promise<IntegrationHealth>;
}

export class MockSocialProvider implements SocialMessagingProvider {
  readonly mode = "MOCK" as const;
  async sendReply(): Promise<SendResult> {
    return { ok: true, externalId: `mid.SIM_${randomUUID()}`, source: "SIMULATED", status: "SENT" };
  }
  async getIntegrationHealth(platform: SocialPlatform): Promise<IntegrationHealth> {
    return { provider: platform, status: "DEMO_MODE", mode: "MOCK", detail: "Simulated inbound/outbound only. Live use requires Meta app review.", verified: false };
  }
}

export function getSocialProvider(): SocialMessagingProvider {
  return new MockSocialProvider();
}

/** Normalized simulated social inbound event (shape used by /api/webhooks/social in demo mode). */
export const socialInboundSchema = z.object({
  platform: z.enum(["INSTAGRAM", "FACEBOOK"]),
  senderId: z.string().regex(/^[A-Za-z0-9_.-]{3,64}$/),
  senderName: z.string().min(1).max(120),
  messageId: z.string().min(3).max(200),
  text: z.string().min(1).max(2000),
});
export type SocialInbound = z.infer<typeof socialInboundSchema>;
