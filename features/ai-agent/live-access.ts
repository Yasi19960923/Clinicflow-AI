import "server-only";
import type { Tx } from "@/lib/db";
import { env } from "@/lib/env";

/**
 * Who may use LIVE (paid) AI. One decision per organization drives both the response model and the embedding provider,
 * so an organization's knowledge index and its query embeddings always come from the same provider.
 *
 * Live AI needs ALL of: an OpenAI key, the organization listed in LIVE_AI_ORGANIZATION_IDS, and the organization not
 * being a public demo sandbox. Everything else uses the deterministic mock provider, so anonymous visitors can never
 * consume paid AI, and the app stays fully functional without a key.
 *
 * Once live access is granted there is no silent fallback: a deprecated or unpriced model is refused by the spend
 * ledger (features/ai-agent/spend.ts) and the turn is handed over to staff instead of switching providers.
 */
export type LiveAccess = { live: true } | { live: false; reason: "NO_API_KEY" | "NOT_AUTHORIZED" | "DEMO_SANDBOX" | "UNKNOWN_ORGANIZATION" };

export function decideLiveAccess(cfg: { apiKeyConfigured: boolean; allowedOrgIds: readonly string[] }, org: { id: string; isDemo: boolean } | null): LiveAccess {
  if (!cfg.apiKeyConfigured) return { live: false, reason: "NO_API_KEY" };
  if (!org) return { live: false, reason: "UNKNOWN_ORGANIZATION" };
  if (org.isDemo) return { live: false, reason: "DEMO_SANDBOX" };
  if (!cfg.allowedOrgIds.includes(org.id.toLowerCase())) return { live: false, reason: "NOT_AUTHORIZED" };
  return { live: true };
}

/**
 * Whether an organization is on the live-AI allowlist (LIVE_AI_ORGANIZATION_IDS), independent of the key. In this
 * deployment such organizations are PRIVATE showcases: every entry point that names its organization itself rather
 * than taking it from a verified membership refuses them, so no anonymous visitor and no holder of a shared
 * integration credential can spend their budget:
 *  - the anonymous website widget (features/conversations/widget.ts), new and existing sessions;
 *  - the machine-ingestion endpoints /api/internal/messages and /api/internal/events, which take the organization id
 *    from the request body (n8n WF01 forwards it from its own webhook caller).
 * Callers answer exactly as for an unknown organization, so the check does not reveal which organizations are live.
 */
export function isLiveAiOrganization(orgId: string): boolean {
  return env().LIVE_AI_ORGANIZATION_IDS.includes(orgId.toLowerCase());
}

export async function liveAccessFor(tx: Tx, orgId: string): Promise<LiveAccess> {
  const e = env();
  if (!e.OPENAI_API_KEY) return { live: false, reason: "NO_API_KEY" };
  // Read under the caller's own role: a user transaction (withUser) sees only organizations it is a member of (RLS
  // org_select), and verified webhooks / workers already run as the service role. An organization the caller cannot
  // see is treated as unknown, which keeps it on the mock.
  const [org] = await tx<{ id: string; is_demo: boolean }[]>`select id, is_demo from organizations where id = ${orgId}`;
  return decideLiveAccess({ apiKeyConfigured: true, allowedOrgIds: e.LIVE_AI_ORGANIZATION_IDS }, org ? { id: org.id, isDemo: org.is_demo } : null);
}
