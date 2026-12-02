# Changelog

All notable changes to this project. Format: Keep a Changelog. Dates are Asia/Dubai.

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
