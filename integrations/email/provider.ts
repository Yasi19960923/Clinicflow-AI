import { randomUUID } from "node:crypto";
import { withService } from "@/lib/db";
import { env, liveMessagingAllowed } from "@/lib/env";
import { fetchWithTimeout, type IntegrationHealth, type SendResult } from "@/integrations/types";

export type EmailMessage = { organizationId: string | null; to: string; subject: string; text: string; purpose: string };

export interface EmailProvider {
  readonly mode: "MOCK" | "LIVE";
  send(msg: EmailMessage): Promise<SendResult>;
  getIntegrationHealth(): Promise<IntegrationHealth>;
}

/** Mock provider: writes to the mock outbox table (viewable in Settings → Email outbox). */
export class MockEmailProvider implements EmailProvider {
  readonly mode = "MOCK" as const;
  async send(msg: EmailMessage): Promise<SendResult> {
    await withService((tx) => tx`
      insert into mock_email_outbox (organization_id, to_address, subject, body, purpose)
      values (${msg.organizationId}, ${msg.to}, ${msg.subject}, ${msg.text}, ${msg.purpose})`);
    return { ok: true, externalId: `mock-email-${randomUUID()}`, source: "SIMULATED", status: "SENT" };
  }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    return { provider: "EMAIL", status: "DEMO_MODE", mode: "MOCK", detail: "Mock mailbox — emails are stored, never sent.", verified: false };
  }
}

/**
 * Resend adapter (POST https://api.resend.com/emails). Implemented against the
 * provider's documented REST contract; NOT live-tested in this repository.
 */
export class ResendEmailProvider implements EmailProvider {
  readonly mode = "LIVE" as const;
  constructor(private readonly apiKey: string, private readonly from: string) {}
  async send(msg: EmailMessage): Promise<SendResult> {
    try {
      const res = await fetchWithTimeout("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: this.from, to: [msg.to], subject: msg.subject, text: msg.text }),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string };
      if (!res.ok || !json.id) return { ok: false, errorCode: `EMAIL_${res.status}`, retryable: res.status >= 500 || res.status === 429, source: "PROVIDER" };
      return { ok: true, externalId: json.id, source: "PROVIDER", status: "SENT" };
    } catch {
      return { ok: false, errorCode: "EMAIL_NETWORK_ERROR", retryable: true, source: "PROVIDER" };
    }
  }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    return { provider: "EMAIL", status: "CONNECTED", mode: "LIVE", detail: "Credentials configured (connectivity not verified)", verified: false };
  }
}

export function getEmailProvider(): EmailProvider {
  const e = env();
  if (liveMessagingAllowed() && e.EMAIL_PROVIDER === "resend" && e.EMAIL_API_KEY && e.EMAIL_FROM_ADDRESS) {
    return new ResendEmailProvider(e.EMAIL_API_KEY, e.EMAIL_FROM_ADDRESS);
  }
  return new MockEmailProvider();
}
