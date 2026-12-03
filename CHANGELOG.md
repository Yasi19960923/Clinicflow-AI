# Changelog

All notable changes to this project. Format: Keep a Changelog. Dates are Asia/Dubai.

## [0.3.0] — 2026-12-03
### Added
- Complete Arabic UI with RTL: every dashboard page, form, status/enum label, toast, API error message (by error code), notification title, onboarding, auth, landing and privacy page. Messages split per area under `messages/{en,ar}/`; catalog parity unit test.
- Nonce-based Content-Security-Policy generated per request in `proxy.ts` (`script-src 'self' 'nonce-…' 'strict-dynamic'`, no `'unsafe-inline'` scripts); deny-all CSP for API routes.
- Playwright: axe-core WCAG 2.1 A/AA scan of 22 routes in EN and AR, Arabic mobile RTL test, CSP nonce + blocked-injection tests, shared authenticated setup project.
- `scripts/n8n-local-verify.mjs`: end-to-end verification of n8n Workflow 01 with a per-run demo header credential (8/8 checks).
- `.gitleaks.toml` with an exact-match allowlist for synthetic identifiers; `workflow_dispatch` CI trigger.
- Arabic and mobile screenshots.
### Changed
- CI actions upgraded to verified Node 24 releases (checkout v7.0.1, setup-node v7.1.0, upload-artifact v7.0.2, pnpm/action-setup v6.1.1, gitleaks-action v3.0.0), pinned by SHA.
- Darker badge text and muted-foreground tokens for WCAG AA contrast.
### Fixed
- Horizontal overflow on phones (grid items and `sr-only` table cells escaping scroll containers).
- Focusable chart SVGs inside `aria-hidden` containers; accessible names that didn't include visible text.
- Bidirectional text in Arabic views (phone numbers, emails, identifiers and English data rendered as LTR islands).

## [0.2.0] — 2026-12-02
### Added
- Local signup completion in development via `/dev/mailbox`; `POST /api/contacts`; `GET /api/integrations/health`.
- Daily retention purge job enforcing per-organization retention policies.
- n8n: manual test triggers, structural validator (`scripts/validate-n8n-workflows.mjs`); verified import into n8n 2.49.9 and execution of 11 workflows against ClinicFlow.
- E2E: website widget → WEBSITE lead (Scenario A); register → verify → onboarding → dashboard.
- Documentation set: API + OpenAPI, integrations, threat model, privacy, production readiness, deployment, demo guide, testing, job alignment, portfolio and interview docs, final audit; screenshots of the real app.
### Fixed
- Outbox/job writes inside user (RLS) transactions; outbox correlation ID default.
- AI false-booking-claim guard, Arabic greeting detection, Arabic service matching, unknown-price handling.
- Page-level auth guard (redirect instead of throw).

## [0.1.0] — 2026-12-02
### Added
- Supabase-compatible schema with RLS, local auth shim, deterministic synthetic seed (two tenants).
- Booking engine, AI agent with deterministic safety and tools, messaging pipeline and policy, outbox + job worker, provider adapters with mocks.
- Next.js app: landing, auth, onboarding, dashboard, CRM, inbox, appointments, calendar, services, knowledge base, AI center, automations, follow-ups, handover, analytics, settings, demo center, website widget.
- Unit, security, SQL, integration, AI eval and E2E test suites; CI workflow; 12 n8n workflows; Docker Compose for n8n.
