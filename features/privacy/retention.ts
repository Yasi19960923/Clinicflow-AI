import { withService } from "@/lib/db";
import { writeAudit } from "@/features/audit/log";

export type PurgeSummary = { organizations: number; webhookEvents: number; aiInteractions: number; messagesRedacted: number; auditLogs: number; mockEmails: number };

/**
 * Enforces each organization's retention_policies:
 *  - webhook_events older than the window are deleted,
 *  - ai_interactions (and their usage events, via cascade) are deleted,
 *  - message bodies are redacted (rows and counts are kept for reporting),
 *  - audit_logs older than the window are deleted,
 *  - mock outbox emails are deleted after 30 days.
 * Database backups and provider-side copies are out of scope (documented).
 */
export async function purgeExpiredData(opts: { orgId?: string } = {}): Promise<PurgeSummary> {
  return withService(async (tx) => {
    const policies = await tx<Array<{ organization_id: string; message_retention_days: number; webhook_payload_retention_days: number; ai_interaction_retention_days: number; audit_log_retention_days: number }>>`
      select organization_id, message_retention_days, webhook_payload_retention_days, ai_interaction_retention_days, audit_log_retention_days
      from retention_policies where (${opts.orgId ?? null}::uuid is null or organization_id = ${opts.orgId ?? null}::uuid)`;
    const s: PurgeSummary = { organizations: policies.length, webhookEvents: 0, aiInteractions: 0, messagesRedacted: 0, auditLogs: 0, mockEmails: 0 };
    for (const p of policies) {
      const org = p.organization_id;
      const w = await tx`delete from webhook_events where organization_id = ${org} and received_at < now() - make_interval(days => ${p.webhook_payload_retention_days}) returning id`;
      const a = await tx`delete from ai_interactions where organization_id = ${org} and created_at < now() - make_interval(days => ${p.ai_interaction_retention_days}) returning id`;
      const m = await tx`update messages set body = '[expired per retention policy]' where organization_id = ${org}
        and created_at < now() - make_interval(days => ${p.message_retention_days}) and body <> '[expired per retention policy]' returning conversation_id`;
      if (m.length) {
        await tx`update conversations c set last_message_preview = '[expired per retention policy]' where c.organization_id = ${org}
          and c.last_message_at < now() - make_interval(days => ${p.message_retention_days})`;
      }
      const l = await tx`delete from audit_logs where organization_id = ${org} and created_at < now() - make_interval(days => ${p.audit_log_retention_days}) returning id`;
      const e = await tx`delete from mock_email_outbox where organization_id = ${org} and created_at < now() - interval '30 days' returning id`;
      s.webhookEvents += w.length; s.aiInteractions += a.length; s.messagesRedacted += m.length; s.auditLogs += l.length; s.mockEmails += e.length;
      if (w.length + a.length + m.length + l.length + e.length > 0) {
        await writeAudit(tx, org, { userId: null, type: "SYSTEM" }, "privacy.retention_purge", "retention_policy", org, { webhookEvents: w.length, aiInteractions: a.length, messagesRedacted: m.length, auditLogs: l.length });
      }
    }
    // Organization-less auth emails in the mock outbox (local auth) — short retention.
    const orphan = await tx`delete from mock_email_outbox where organization_id is null and created_at < now() - interval '7 days' returning id`;
    s.mockEmails += orphan.length;
    return s;
  });
}
