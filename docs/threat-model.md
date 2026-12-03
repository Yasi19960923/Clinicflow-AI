# Threat model

Scope: the ClinicFlow AI web app, its APIs, database, AI agent, webhooks, widget and n8n integration. Assets: tenant data (contacts, conversations, appointments), credentials and integration secrets, AI budget, messaging reputation (WhatsApp number), audit integrity. Trust boundaries: browser ↔ app, widget iframe ↔ app, Meta/email providers ↔ webhooks, n8n ↔ internal APIs, app ↔ OpenAI, app ↔ database.

| Threat | Mitigation in this codebase | Verified by |
|---|---|---|
| Broken access control / IDOR | `authed({permission})` server checks + RLS on every table (`app.has_role`), lookups always filtered by the server-resolved org | SQL tests, integration tests, E2E viewer test |
| Cross-tenant leakage (reads, writes, links, search, retrieval, realtime) | RLS deny-by-default + `FORCE`; composite `(organization_id, id)` FKs; retrieval filters by org; realtime publication relies on RLS | `supabase/tests/01_tenant_isolation.sql`, `queue-and-tenancy.test.ts`, Scenario H E2E |
| Forged organization ID | No API accepts org IDs from clients for tenant operations; org switch only to validated memberships; RLS rejects forged rows (42501) | SQL + integration tests |
| SQL injection | Parameterized tagged templates only; keyword search sanitizes tokens before `to_tsquery`; `LIKE` patterns escaped | Code review; unit tests |
| XSS | React escaping; no `dangerouslySetInnerHTML` with user data (only JSON-LD from constants and a constant theme script); knowledge bodies rendered as text; nonce-based CSP blocks injected inline scripts | Code review; E2E stored-XSS simulation (`tests/e2e/i18n-a11y.spec.ts`) |
| CSRF | SameSite=Lax cookies + Origin/`Sec-Fetch-Site` checks on all cookie-authenticated mutations | E2E (API calls require origin) |
| SSRF | Admin-configured URLs validated (`assertSafeOutboundUrl`: https, public DNS host, no IP/credentials/ports/internal names); provider hosts fixed in code; `redirect: "error"` for CRM webhook | `tests/security` |
| Authentication bypass / session theft | Signed HS256 session JWT (issuer/audience) + server-side session row checked on every request; httpOnly, Secure (prod), SameSite; revocation on logout/password reset | Integration auth test |
| Credential leakage | Secrets only in env; integration secrets AES-256-GCM encrypted and column-level hidden from API roles; logs redacted; gitleaks in CI | SQL test (column privilege), unit tests |
| Webhook spoofing | `X-Hub-Signature-256` over raw body, timing-safe compare; HMAC + timestamp for internal/email/n8n | `tests/security`, E2E invalid signature |
| Webhook replay / duplicates | ±5 min timestamp window (internal); `webhook_events` and `messages` dedup keys; monotonic delivery statuses | Integration dedup test |
| Prompt injection | Deterministic refusal before the model; documents treated as quoted untrusted data; prompt states documents can't change rules; tools are scoped and cannot query arbitrary data | 4 injection eval cases, integration test |
| AI tool abuse | 15 narrow tools with Zod schemas, conversation/contact-scoped, mutating tools disabled in playground, mutations only via server-held pending actions + explicit YES, max 4 rounds, one tool call per round, 6 per turn | Evals (forbidden tools), integration journey |
| Harmful medical output | Deterministic clinical/urgent detection (EN/AR) with fixed replies and handover; false-booking-claim guard | 13 medical/urgent eval cases |
| Unsafe uploads | No file uploads in the MVP; knowledge accepts Markdown/plain text only, HTML stripped; CSV import parsed as data, size/row limits | Unit tests |
| Excessive data exposure | Minimal payloads in jobs/outbox/n8n claims; widget can only read its own conversation; internal notes never sent to widget; marketer role cannot read messages | SQL test (marketer) |
| Denial of service / cost abuse | DB-backed rate limits (login, register, demo, widget, APIs), body size caps, AI daily budgets + demo quotas (every sandbox turn counts; reset keeps the quota), global demo cap, request timeouts. Paid AI is hard-capped deployment-wide by atomic worst-case reservations (`features/ai-agent/spend.ts`); unpriced models and ledger errors fail closed | Integration: parallel turns/reservations vs the cap, tool rounds, failure reconciliation, demo quota |
| Automated messaging abuse / spam | Consent + opt-out policy, 24h window, template approval, no broadcast feature, follow-up step limit, live messaging off by default | Unit + integration tests |
| Dependency / supply chain | Exact pinned versions + lockfile, `pnpm audit` in CI (clean at time of writing), SHA-pinned actions (verify SHAs via Dependabot), `onlyBuiltDependencies` allowlist | CI config |
| Audit tampering | Append-only trigger; no UPDATE/DELETE grants or policies | SQL test |

## Residual risks
`'unsafe-inline'` styles in CSP (scripts are nonce-only); rate limiting in PostgreSQL (fine for demo scale, use Redis/edge at scale); no DNS-rebinding pinning for outbound URLs; mock evals don't measure live-model behaviour; no WAF/bot protection on the public demo endpoint beyond rate limits; Supabase Auth path not live-tested.
