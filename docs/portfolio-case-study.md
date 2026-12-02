# Case study — ClinicFlow AI

*Independent portfolio project. All data is synthetic; no business results are claimed.*

## Business problem
UAE aesthetic, dermatology and dental clinics receive inquiries 24/7 across WhatsApp, websites, Instagram and email. Reception teams answer repetitive questions, follow-ups and reminders are manual, and clinical questions must reach qualified people quickly — while patient data is sensitive and messaging channels have strict rules (WhatsApp's 24-hour window, templates, opt-outs).

## Solution
A multi-tenant workspace where an AI assistant handles administrative conversations from approved knowledge, captures and scores leads, books consultations through a transactional booking engine, and hands anything clinical, urgent or unverifiable to humans — with automations (confirmations, reminders, follow-ups, no-show recovery, failure recovery) run by a built-in executor or n8n.

## Architecture & key decisions
- **Modular monolith** (Next.js 16) over microservices — one deployable, clear `features/*` domains.
- **Security in the database**: RLS on every table, composite tenant foreign keys, `SET LOCAL ROLE authenticated` per request (PostgREST semantics) so the same policies protect local, CI and Supabase.
- **Correctness by constraint**: a GiST exclusion constraint prevents double-booking even under concurrency; unique keys make webhooks, jobs and messages idempotent.
- **Deterministic AI safety first**, LLM second: medical/urgent/injection handling never depends on the model; bookings require a server-held pending action and an explicit "YES".
- **Transactional outbox + DB job queue** with leases, backoff + jitter and dead-letter; **one authoritative executor** per workflow (built-in or n8n).
- **Mocks that run real logic**, honestly labeled "simulated", so the full product is demonstrable offline.

## Customer journey
Inquiry (WhatsApp/widget) → verified webhook → contact & lead upsert + scoring → safety check → AI answer from approved knowledge or slot offer → customer picks a slot → explicit YES → transactional booking → outbox → confirmation + 24h/2h reminders + calendar sync → follow-up or no-show recovery → analytics.

## AI safety
Fixed replies for urgent symptoms (998 guidance) and clinical questions with clinician handover; prompt-injection and cross-customer data requests refused; Emirates ID / card details discouraged; approved prices only; no booking claims without backend success; AI paused while a human owns the conversation; budgets and quotas. Evaluated with 63 deterministic cases (all passing on the mock provider).

## Security approach
Server-side permissions + RLS, validated memberships, HMAC-verified webhooks with replay protection, encrypted integration secrets, CSP/HSTS, CSRF checks, DB-backed rate limits, SSRF guard, formula-safe CSV export, redacted logs, append-only audit log, retention enforcement, data export/erasure.

## Testing evidence (latest run in `docs/final-audit.md`)
Unit/security, SQL RLS tests, DB integration tests (concurrency, journeys, queue semantics, tenant isolation, auth, retention), 63 AI evals, Playwright E2E (desktop + mobile, EN + AR), n8n import + execution verification.

## Implementation challenges
- Making RLS work identically on plain PostgreSQL (CI) and Supabase → small local auth shim + role switching.
- Users must not write system tables, yet events must be atomic with business writes → scoped `asSystem()` privilege switch inside the same transaction (found by integration tests).
- Avoiding false "booked" claims while allowing phrases like "nothing has been booked" → precise guard regex validated by evals.
- n8n 2.x requires Node ≥ 24 outside Docker → verification with a pinned Node 24 runtime.

## Known limitations
External integrations not live-tested; polling instead of Supabase Realtime; CSP `'unsafe-inline'`; mock-model evals; not deployed. See `production-readiness.md`.

## Potential business impact (projected, not measured)
Faster first responses outside office hours, fewer repetitive reception tasks, fewer missed follow-ups and no-shows through reminders, and consistent lead tracking. Any real impact would need measurement in a pilot with real consent and governance.
