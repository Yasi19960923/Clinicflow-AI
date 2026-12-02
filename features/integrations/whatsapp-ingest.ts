import { withService } from "@/lib/db";
import { log } from "@/lib/observability/logger";
import { parseIncomingWebhook } from "@/integrations/whatsapp/webhook";
import { processInboundMessage, type InboundResult } from "@/features/conversations/pipeline";

const STATUS_RANK: Record<string, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4 };

/**
 * Process a (signature-verified or simulated) WhatsApp webhook payload:
 *  - persist the raw event with a dedup key BEFORE processing,
 *  - map phone_number_id -> organization (never from payload-provided org ids),
 *  - process messages through the shared pipeline,
 *  - apply delivery statuses idempotently and monotonically (out-of-order safe).
 */
export async function ingestWhatsAppPayload(payload: unknown, opts: { source: "WHATSAPP" | "SIMULATOR"; orgIdOverride?: string; simulateSendFailure?: boolean; correlationId?: string }) {
  const { messages, statuses } = parseIncomingWebhook(payload);
  const results: Array<InboundResult | { duplicate: true; externalId: string }> = [];
  for (const m of messages) {
    const orgId = opts.orgIdOverride ?? (await resolveOrgByPhoneNumberId(m.phoneNumberId));
    if (!orgId) {
      log.warn("whatsapp.unmapped_phone_number", { source: opts.source });
      continue;
    }
    const fresh = await withService(async (tx) => {
      const rows = await tx`insert into webhook_events (organization_id, provider, event_kind, dedup_key, signature_valid, payload, status)
        values (${orgId}, ${opts.source}, 'message', ${m.externalId}, true, ${tx.json({ type: m.type, from: "redacted", ts: m.timestamp.toISOString() })}, 'RECEIVED')
        on conflict (provider, dedup_key) do nothing returning id`;
      return rows.length > 0;
    });
    if (!fresh) {
      results.push({ duplicate: true, externalId: m.externalId });
      continue;
    }
    if (!m.text) {
      await withService((tx) => tx`update webhook_events set status = 'IGNORED', processed_at = now(), error_code = 'UNSUPPORTED_MESSAGE_TYPE' where provider = ${opts.source} and dedup_key = ${m.externalId}`);
      continue;
    }
    const r = await processInboundMessage({ orgId, channel: "WHATSAPP", identity: { waId: m.waId, name: m.profileName }, text: m.text, externalId: m.externalId, receivedAt: m.timestamp, correlationId: opts.correlationId, simulateSendFailure: opts.simulateSendFailure });
    await withService((tx) => tx`update webhook_events set status = 'PROCESSED', processed_at = now() where provider = ${opts.source} and dedup_key = ${m.externalId}`);
    results.push(r);
  }
  for (const s of statuses) {
    await withService(async (tx) => {
      const [msg] = await tx<{ id: string; organization_id: string; delivery_status: string; delivery_source: string }[]>`
        select id, organization_id, delivery_status, delivery_source from messages where external_message_id = ${s.externalId} limit 1`;
      if (!msg) return;
      const inserted = await tx`insert into message_delivery_events (organization_id, message_id, status, source, provider_timestamp, error_code, dedup_key)
        values (${msg.organization_id}, ${msg.id}, ${s.status}, ${opts.source === "WHATSAPP" ? "PROVIDER" : "SIMULATED"}, ${s.timestamp}, ${s.errorCode}, ${`${s.externalId}:${s.status}`})
        on conflict do nothing returning id`;
      // Only move forward (sent -> delivered -> read); failures always recorded.
      if (inserted.length && (STATUS_RANK[s.status] ?? 0) > (STATUS_RANK[msg.delivery_status] ?? 0)) {
        await tx`update messages set delivery_status = ${s.status}, delivery_source = ${opts.source === "WHATSAPP" ? "PROVIDER" : "SIMULATED"} where id = ${msg.id}`;
      }
    });
  }
  return results;
}

async function resolveOrgByPhoneNumberId(phoneNumberId: string): Promise<string | null> {
  const [row] = await withService((tx) => tx<{ organization_id: string }[]>`
    select organization_id from integration_connections where provider = 'WHATSAPP' and external_account_id = ${phoneNumberId} and mode = 'LIVE'`);
  return row?.organization_id ?? null;
}
