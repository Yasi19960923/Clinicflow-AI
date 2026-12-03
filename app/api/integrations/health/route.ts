import { authed, ok } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { env, isDemoMode, liveMessagingAllowed } from "@/lib/env";
import { modelStatus } from "@/lib/openai/client";

/**
 * Integration status for the active organization. Distinguishes saved
 * configuration (`status`, `mode`) from verified connectivity (`verified`).
 * Never returns secrets — only a write-only hint.
 */
export const GET = authed({ permission: "integrations:view" }, async (_req, ctx) => {
  const e = env();
  const rows = await withUser(ctx.userId, (tx) => tx<Array<{ provider: string; status: string; mode: string; secret_hint: string | null; last_checked_at: Date | null; verified_at: Date | null; last_error_code: string | null }>>`
    select provider, status, mode, secret_hint, last_checked_at, verified_at, last_error_code from integration_connections where organization_id = ${ctx.orgId} order by provider`);
  return ok({
    demoMode: isDemoMode(),
    liveMessagingAllowed: liveMessagingAllowed(),
    platform: {
      ai: e.OPENAI_API_KEY ? (e.LIVE_AI_ORGANIZATION_IDS.length ? "openai-authorized-orgs-only" : "mock") : "mock",
      aiModel: e.OPENAI_MODEL, aiModelStatus: modelStatus(e.OPENAI_MODEL),
      whatsapp: e.WHATSAPP_ACCESS_TOKEN && e.WHATSAPP_APP_SECRET ? "credentials-present" : "simulator",
      email: e.EMAIL_PROVIDER === "resend" && e.EMAIL_API_KEY ? "resend-configured" : "mock",
      n8n: e.N8N_BASE_URL ? "configured" : "not-configured",
    },
    integrations: rows.map((r) => ({ ...r, verified: Boolean(r.verified_at) })),
  });
});
