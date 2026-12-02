/**
 * External CRM connector. Default: ClinicFlow's internal CRM (no sync). The
 * generic REST connector POSTs HMAC-signed JSON to a configured, validated
 * HTTPS endpoint (HubSpot/Zoho can be integrated via n8n or their APIs — not
 * implemented here). Loop prevention: inbound updates are stamped with
 * last_sync_origin=EXTERNAL and are not echoed back.
 */
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { hmacSha256Hex } from "@/lib/security/crypto";
import { assertSafeOutboundUrl } from "@/lib/security/ssrf";
import { fetchWithTimeout, ProviderError, type IntegrationHealth } from "@/integrations/types";

export type CrmEntity = "CONTACT" | "LEAD";
export type CrmRecord = Record<string, string | number | boolean | null>;

export interface CrmProvider {
  readonly name: "internal" | "mock" | "rest";
  createContact(data: CrmRecord): Promise<{ externalId: string }>;
  updateContact(externalId: string, data: CrmRecord): Promise<void>;
  createLead(data: CrmRecord): Promise<{ externalId: string }>;
  updateLead(externalId: string, data: CrmRecord): Promise<void>;
  updateLeadStage(externalId: string, stage: string): Promise<void>;
  retrieveExternalRecord(entity: CrmEntity, externalId: string): Promise<CrmRecord | null>;
  getIntegrationHealth(): Promise<IntegrationHealth>;
}

export function applyFieldMapping(record: CrmRecord, mapping: Record<string, string>): CrmRecord {
  const out: CrmRecord = {};
  for (const [internal, external] of Object.entries(mapping)) if (internal in record) out[external] = record[internal] ?? null;
  return out;
}

export class MockCrmProvider implements CrmProvider {
  readonly name = "mock" as const;
  private readonly store = new Map<string, CrmRecord>();
  constructor(private readonly failAll = false) {}
  private guard() {
    if (this.failAll) throw new ProviderError("EXTERNAL_CRM_UNAVAILABLE", true, "Simulated CRM endpoint unavailable");
  }
  async createContact(data: CrmRecord) { this.guard(); const id = `mockcrm_c_${randomUUID()}`; this.store.set(id, data); return { externalId: id }; }
  async updateContact(id: string, data: CrmRecord) { this.guard(); this.store.set(id, { ...this.store.get(id), ...data }); }
  async createLead(data: CrmRecord) { this.guard(); const id = `mockcrm_l_${randomUUID()}`; this.store.set(id, data); return { externalId: id }; }
  async updateLead(id: string, data: CrmRecord) { this.guard(); this.store.set(id, { ...this.store.get(id), ...data }); }
  async updateLeadStage(id: string, stage: string) { this.guard(); this.store.set(id, { ...this.store.get(id), stage }); }
  async retrieveExternalRecord(_e: CrmEntity, id: string) { this.guard(); return this.store.get(id) ?? null; }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    return { provider: "EXTERNAL_CRM", status: "DEMO_MODE", mode: "MOCK", detail: "Mock external CRM (in-memory).", verified: false };
  }
}

export class RestWebhookCrmProvider implements CrmProvider {
  readonly name = "rest" as const;
  constructor(private readonly url: string, private readonly secret: string) {
    assertSafeOutboundUrl(url);
  }
  private async send(action: string, payload: unknown): Promise<Record<string, unknown>> {
    const body = JSON.stringify({ action, payload, sentAt: new Date().toISOString() });
    const res = await fetchWithTimeout(this.url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", "X-ClinicFlow-Signature": `sha256=${hmacSha256Hex(this.secret, body)}` },
      body,
    });
    if (!res.ok) throw new ProviderError(`EXTERNAL_CRM_${res.status}`, res.status >= 500 || res.status === 429);
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  }
  async createContact(data: CrmRecord) { const r = await this.send("contact.create", data); return { externalId: String(r.id ?? randomUUID()) }; }
  async updateContact(externalId: string, data: CrmRecord) { await this.send("contact.update", { externalId, ...data }); }
  async createLead(data: CrmRecord) { const r = await this.send("lead.create", data); return { externalId: String(r.id ?? randomUUID()) }; }
  async updateLead(externalId: string, data: CrmRecord) { await this.send("lead.update", { externalId, ...data }); }
  async updateLeadStage(externalId: string, stage: string) { await this.send("lead.stage", { externalId, stage }); }
  async retrieveExternalRecord(entity: CrmEntity, externalId: string) { const r = await this.send("record.get", { entity, externalId }); return (r.record as CrmRecord) ?? null; }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    return { provider: "EXTERNAL_CRM", status: "CONNECTED", mode: "LIVE", detail: "REST webhook configured (connectivity not verified).", verified: false };
  }
}

export function getCrmProvider(opts: { simulateFailure?: boolean } = {}): CrmProvider {
  const e = env();
  if (e.CRM_WEBHOOK_URL && e.CRM_WEBHOOK_SECRET && !opts.simulateFailure && e.APP_MODE !== "demo") return new RestWebhookCrmProvider(e.CRM_WEBHOOK_URL, e.CRM_WEBHOOK_SECRET);
  return new MockCrmProvider(Boolean(opts.simulateFailure));
}
