# Security policy

ClinicFlow AI is a **portfolio project that runs on synthetic data only**. It is not certified for, and must not be used with, real patient data.

## Reporting a vulnerability
Please open a private GitHub security advisory on this repository (Security → Advisories → Report a vulnerability). Do not include real personal data in reports. We aim to acknowledge reports within 5 business days.

## Security model (summary)
- **Tenant isolation:** PostgreSQL Row Level Security on every public table (deny by default), composite tenant foreign keys, server-side permission checks, and organization resolution from validated memberships only. Verified by `pnpm test:db`, `pnpm test:integration` and E2E tests.
- **Authentication:** signed httpOnly session cookies backed by revocable server-side sessions (local mode) or Supabase Auth (implemented, not live-tested). On a hosted Supabase database the app never writes the `auth` schema: users are created/deleted only through the Supabase Auth Admin API (`lib/auth/identity.ts`, server-only `SUPABASE_SECRET_KEY`), the built-in password provider is disabled, and the local DB tooling refuses Supabase URLs. bcrypt password hashes, single-use hashed tokens for verification/reset, rate-limited auth endpoints, no account enumeration.
- **Webhooks:** WhatsApp/Meta `X-Hub-Signature-256` over the raw body with timing-safe comparison; internal/n8n/email endpoints use HMAC over `timestamp.body` with a ±5 minute replay window; dedup keys for at-least-once delivery.
- **AI:** deterministic safety pre-classification (urgent/clinical/injection/data requests) before any model call, scoped tools with Zod-validated I/O, server-held confirmation for mutations, false-confirmation guard, budgets and rate limits.
- **Web:** per-request nonce-based CSP from `proxy.ts` (`script-src 'self' 'nonce-…' 'strict-dynamic'`, no `'unsafe-inline'` scripts; `style-src` keeps `'unsafe-inline'` for inline style attributes; API routes get `default-src 'none'`), HSTS, `X-Frame-Options: DENY` (widget routes use an allowlisted `frame-ancestors`), CSRF same-origin checks on cookie-authenticated mutations, Zod validation, body size limits, DB-backed rate limiting, SSRF guard for admin-configured URLs, CSV formula-injection protection, redacted structured logs, append-only audit log.
- **Secrets:** environment variables only; integration secrets encrypted with AES-256-GCM (`INTEGRATION_ENCRYPTION_KEY`) and never returned to clients; CI runs gitleaks and `pnpm audit`.

See `docs/threat-model.md` for the full STRIDE-style analysis and `docs/production-readiness.md` for the gaps that must be closed before any production use.

## Key rotation
- `APP_SESSION_SECRET`: rotate → all sessions become invalid (users sign in again). Server-side sessions can also be revoked individually (`private.auth_sessions.revoked_at`).
- `INTERNAL_API_SECRET`, `CRON_SECRET`, `N8N_WEBHOOK_SECRET`, `EMAIL_WEBHOOK_SECRET`: rotate in the app and the caller (n8n / scheduler) together; requests signed with the old secret fail closed.
- `INTEGRATION_ENCRYPTION_KEY`: re-encrypt stored secrets with the new key before removing the old one (re-save each integration secret in Settings → Integrations). Envelope format is versioned (`v1.`) to allow dual-key rotation in future.
- Provider tokens (WhatsApp, OpenAI, email): revoke at the provider, then save the new value in Settings (write-only).
