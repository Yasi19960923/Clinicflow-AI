import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser, withService } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { env, isDemoMode } from "@/lib/env";
import { encryptSecret, secretHint } from "@/lib/security/crypto";
import { assertSafeOutboundUrl } from "@/lib/security/ssrf";
import { writeAudit } from "@/features/audit/log";
import { getWhatsAppProvider } from "@/integrations/whatsapp/provider";
import { getEmailProvider } from "@/integrations/email/provider";
import { getCalendarProvider } from "@/integrations/calendar/provider";
import { getCrmProvider } from "@/integrations/crm/provider";
import { getSocialProvider } from "@/integrations/social/provider";

const PROVIDERS = ["WHATSAPP", "EMAIL", "INSTAGRAM", "FACEBOOK", "GOOGLE_CALENDAR", "EXTERNAL_CRM", "N8N", "OPENAI"] as const;
const schema = z.object({
  externalAccountId: z.string().regex(/^[A-Za-z0-9_.@-]{1,120}$/).nullable().optional(),
  webhookUrl: z.string().url().max(500).nullable().optional(),
  inboundAddress: z.string().email().nullable().optional(),
  secret: z.string().min(8).max(2000).optional(),
});

/** Save configuration. Secrets are AES-GCM encrypted server-side and never returned (only a hint). Saved ≠ verified. */
export const PUT = authed<{ provider: string }>({ permission: "integrations:manage" }, async (req, ctx, p) => {
  const provider = p.provider.toUpperCase();
  if (!(PROVIDERS as readonly string[]).includes(provider)) throw new AppError("NOT_FOUND", "Unknown integration.");
  const b = await readJson(req, schema);
  if (b.webhookUrl) assertSafeOutboundUrl(b.webhookUrl);
  const key = env().INTEGRATION_ENCRYPTION_KEY;
  if (b.secret && !key) throw new AppError("UNAVAILABLE", "INTEGRATION_ENCRYPTION_KEY is not configured; secrets cannot be stored.");
  await withService(async (tx) => {
    const config = { ...(b.webhookUrl ? { webhookUrl: b.webhookUrl } : {}), ...(b.inboundAddress ? { inboundAddress: b.inboundAddress.toLowerCase() } : {}) };
    await tx`insert into integration_connections (organization_id, provider, status, mode, config, external_account_id, encrypted_secrets, secret_hint)
      values (${ctx.orgId}, ${provider}, 'DEMO_MODE', 'MOCK', ${tx.json(config)}, ${b.externalAccountId ?? null}, ${b.secret ? encryptSecret(b.secret, key!) : null}, ${b.secret ? secretHint(b.secret) : null})
      on conflict (organization_id, provider) do update set config = integration_connections.config || excluded.config,
        external_account_id = coalesce(excluded.external_account_id, integration_connections.external_account_id),
        encrypted_secrets = coalesce(excluded.encrypted_secrets, integration_connections.encrypted_secrets),
        secret_hint = coalesce(excluded.secret_hint, integration_connections.secret_hint), verified_at = null`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "integration.configured", "integration", provider, { secretUpdated: Boolean(b.secret), externalAccountId: Boolean(b.externalAccountId) }, ctx.correlationId);
  });
  return ok({ saved: true, verified: false });
});

/** Connectivity check. In demo mode only mock providers are checked and the result is never "verified". */
export const POST = authed<{ provider: string }>({ permission: "integrations:manage", rateLimit: { limit: 10, windowSeconds: 60 } }, async (_req, ctx, p) => {
  const provider = p.provider.toUpperCase();
  const health = provider === "WHATSAPP" ? await getWhatsAppProvider().getIntegrationHealth()
    : provider === "EMAIL" ? await getEmailProvider().getIntegrationHealth()
    : provider === "GOOGLE_CALENDAR" ? await getCalendarProvider().getIntegrationHealth()
    : provider === "EXTERNAL_CRM" ? await getCrmProvider().getIntegrationHealth()
    : provider === "INSTAGRAM" || provider === "FACEBOOK" ? await getSocialProvider().getIntegrationHealth(provider)
    : { provider, status: env().OPENAI_API_KEY && provider === "OPENAI" ? "CONNECTED" : "NOT_CONFIGURED", mode: "MOCK", detail: provider === "N8N" ? (env().N8N_BASE_URL ? "Base URL configured; connectivity check not implemented" : "Not configured") : env().OPENAI_API_KEY ? "API key present (not verified)" : "Mock provider in use", verified: false };
  await withUser(ctx.userId, (tx) => tx`update integration_connections set status = ${health.status}, last_checked_at = now(), verified_at = ${health.verified ? new Date() : null}, last_error_code = ${health.status === "ERROR" ? "CHECK_FAILED" : null}
    where organization_id = ${ctx.orgId} and provider = ${provider}`);
  return ok({ ...health, demoMode: isDemoMode() });
});
