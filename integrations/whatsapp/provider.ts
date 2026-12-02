import { env, liveMessagingAllowed } from "@/lib/env";
import { fetchWithTimeout, type IntegrationHealth, type SendResult } from "@/integrations/types";
import { randomUUID } from "node:crypto";

export interface WhatsAppProvider {
  readonly mode: "MOCK" | "LIVE";
  sendTextMessage(to: string, body: string): Promise<SendResult>;
  sendTemplateMessage(to: string, templateName: string, languageCode: string, bodyParams: string[]): Promise<SendResult>;
  getIntegrationHealth(): Promise<IntegrationHealth>;
}

/** Simulated provider: never contacts Meta. Results are explicitly marked SIMULATED. */
export class MockWhatsAppProvider implements WhatsAppProvider {
  readonly mode = "MOCK" as const;
  constructor(private readonly options: { failNext?: boolean } = {}) {}
  async sendTextMessage(): Promise<SendResult> {
    if (this.options.failNext) return { ok: false, errorCode: "SIMULATED_SEND_FAILURE", retryable: true, source: "SIMULATED" };
    return { ok: true, externalId: `wamid.SIM_${randomUUID()}`, source: "SIMULATED", status: "SENT" };
  }
  async sendTemplateMessage(): Promise<SendResult> {
    return this.sendTextMessage();
  }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    return { provider: "WHATSAPP", status: "DEMO_MODE", mode: "MOCK", detail: "WhatsApp simulator — no messages leave ClinicFlow.", verified: false };
  }
}

/**
 * Live WhatsApp Cloud API adapter (Graph API /{phone-number-id}/messages).
 * Implemented against Meta's documented contract; NOT live-tested here.
 * Only constructed when credentials exist AND LIVE_MESSAGING_ENABLED=true.
 */
export class CloudApiWhatsAppProvider implements WhatsAppProvider {
  readonly mode = "LIVE" as const;
  private readonly base: string;
  constructor(private readonly cfg: { accessToken: string; phoneNumberId: string; version: string }) {
    if (!/^\d{5,20}$/.test(cfg.phoneNumberId)) throw new Error("Invalid WhatsApp phone number id");
    this.base = `https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}`; // fixed host: no SSRF surface
  }
  private async post(body: unknown): Promise<SendResult> {
    try {
      const res = await fetchWithTimeout(`${this.base}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { messages?: Array<{ id: string }>; error?: { code?: number } };
      if (!res.ok || !json.messages?.[0]?.id) {
        return { ok: false, errorCode: `WHATSAPP_${json.error?.code ?? res.status}`, retryable: res.status >= 500 || res.status === 429, source: "PROVIDER" };
      }
      return { ok: true, externalId: json.messages[0].id, source: "PROVIDER", status: "SENT" };
    } catch {
      return { ok: false, errorCode: "WHATSAPP_NETWORK_ERROR", retryable: true, source: "PROVIDER" };
    }
  }
  sendTextMessage(to: string, body: string) {
    return this.post({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body } });
  }
  sendTemplateMessage(to: string, templateName: string, languageCode: string, bodyParams: string[]) {
    return this.post({
      messaging_product: "whatsapp", to, type: "template",
      template: { name: templateName, language: { code: languageCode }, components: bodyParams.length ? [{ type: "body", parameters: bodyParams.map((text) => ({ type: "text", text })) }] : [] },
    });
  }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    try {
      const res = await fetchWithTimeout(`${this.base}?fields=id`, { headers: { Authorization: `Bearer ${this.cfg.accessToken}` } }, 5000);
      return { provider: "WHATSAPP", status: res.ok ? "CONNECTED" : "ERROR", mode: "LIVE", detail: res.ok ? "Graph API reachable" : `Graph API returned ${res.status}`, verified: res.ok };
    } catch {
      return { provider: "WHATSAPP", status: "DEGRADED", mode: "LIVE", detail: "Graph API unreachable", verified: false };
    }
  }
}

export function whatsappCredentialsPresent(): boolean {
  const e = env();
  return Boolean(e.WHATSAPP_ACCESS_TOKEN && e.WHATSAPP_PHONE_NUMBER_ID && e.WHATSAPP_APP_SECRET && e.WHATSAPP_VERIFY_TOKEN);
}

export function getWhatsAppProvider(opts: { failNext?: boolean } = {}): WhatsAppProvider {
  const e = env();
  if (liveMessagingAllowed() && whatsappCredentialsPresent()) {
    return new CloudApiWhatsAppProvider({ accessToken: e.WHATSAPP_ACCESS_TOKEN!, phoneNumberId: e.WHATSAPP_PHONE_NUMBER_ID!, version: e.WHATSAPP_GRAPH_API_VERSION });
  }
  return new MockWhatsAppProvider(opts);
}
