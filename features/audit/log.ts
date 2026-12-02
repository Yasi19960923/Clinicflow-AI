import type { Tx } from "@/lib/db";
import { redact } from "@/lib/observability/logger";

export type AuditActor = { userId: string | null; type?: "USER" | "AI" | "AUTOMATION" | "SYSTEM" | "WEBHOOK" };

/**
 * Append an audit entry in the caller's transaction. Metadata is redacted:
 * identifiers and codes only — never secrets, tokens or message content.
 */
export async function writeAudit(
  tx: Tx,
  orgId: string,
  actor: AuditActor,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown> = {},
  correlationId?: string,
) {
  await tx`
    insert into audit_logs (organization_id, actor_user_id, actor_type, action, entity_type, entity_id, metadata, correlation_id)
    values (${orgId}, ${actor.userId}, ${actor.type ?? "USER"}, ${action}, ${entityType}, ${entityId},
            ${tx.json(redact(metadata) as Record<string, never>)}, ${correlationId ?? null})`;
}
