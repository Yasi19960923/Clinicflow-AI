# Changelog

All notable changes to this project. Format: Keep a Changelog. Dates are Asia/Dubai.

## [Unreleased] — v0.5.0 hosted preview preparation (not deployed)
### Added
- `docs/hosted-preview-v0.5.0.md`: step-by-step setup for Supabase Free, Vercel Hobby (`*.vercel.app`), OpenAI with a $5 budget, no hosted n8n (optional local n8n with the `minimal` profile), mock email. It records pricing and platform limits as checked on official pages through search on 2026-12-03, including the **`gpt-5-mini` shutdown on 2026-12-11** (a model decision is required before live AI).
- `pnpm ai:spend-check` (`scripts/live-spend-check.ts`): fires parallel tiny requests under a temporary cap and checks the spend ledger against the usage OpenAI reports. It runs against a local database only, has a `--fake` mode, and live mode needs `LIVE_SPEND_CHECK_CONFIRM=yes`. Integration-tested with a fake provider; **not yet run against OpenAI**.
### Fixed
- In demo mode, a missing `APP_SESSION_SECRET` fell back to the published dev-only secret even on a hosted database, which would have allowed forged sessions on a preview. The fallback is now local-only; a hosted database needs a secret of at least 32 characters.
### Tests
- unit 175 → 178; integration 37 → 40.

## [0.4.0] — 2026-12-03 — cloud readiness (merged to `main` as `499a3ad`; not deployed)
### Added
- **Hosted migration safety:** `lib/db/target.ts` classifies `DATABASE_URL` (local / Supabase / other remote, `DATABASE_TARGET` override). `db:migrate`, `db:reset` and `test:db` refuse hosted Supabase (they would apply the auth shim, drop the auth schema or create databases) and need `ALLOW_REMOTE_DB_TOOLING=1` for other remote hosts.
- `pnpm db:push:hosted`: pinned Supabase CLI 3.2.0, dry run by default, `--apply` needs `CONFIRM_HOSTED_MIGRATION=<host>`, URL never printed. `pnpm db:rehearse:hosted` pushes the migrations into a disposable local database and runs the SQL policy tests there.
- **Auth schema protection:** `lib/auth/identity.ts` is the only code that creates or deletes users.
  - Backends: local shim (in-transaction) or Supabase Auth Admin API (`SUPABASE_SECRET_KEY`), chosen by database target; fails closed on Supabase without credentials.
  - Seed and demo sandboxes use it.
  - Admin-API users are compensated on failure and deleted only after the tenant transaction commits.
  - Only synthetic identities without memberships are ever deleted, so real accounts invited into a sandbox survive.
- **Supabase Auth** (implemented, not live-tested):
  - session refresh in `proxy.ts`;
  - `/auth/callback` (PKCE code / token hash, same-origin `next` only);
  - password recovery through the callback session;
  - profile creation on first request;
  - invitation acceptance against the Supabase-verified email.
- **Smoke tests:** `pnpm test:smoke` (`playwright.smoke.config.ts`) runs against `SMOKE_BASE_URL` with no server or database access. Read-only by default; `SMOKE_DEMO=1` adds one isolated sandbox check; optional Vercel protection bypass.
- **AI budget:**
  - `OPENAI_DAILY_SPEND_CAP_USD` (deployment-wide estimated USD per UTC day, default 2, `0` blocks live calls) is checked before live model and embedding calls.
  - Live evals require `EVAL_LIVE_CONFIRM=yes` and stop before exceeding `EVAL_MAX_USD` (default 0.25, max 5); `EVAL_MAX_CASES` limits the run. A budget stop exits 3, never pass.
- **n8n schedule profiles** (`standard`, `preview`, `minimal`) with validated per-workflow overrides, an executions-per-month report and `--max-executions` quota check. Scheduler workflows need 14,167, 5,239 and 2,449 executions per month respectively.
- `vercel.json` (frozen-lockfile install, daily scheduler cron as a Hobby-compatible fallback); `maxDuration` on model, seeding and job routes.
- Tests: unit 100 → 150 (target classifier, tooling policy, identity selection, redirect sanitizer, TLS default, spend cap, eval gate, n8n schedules); integration 18 → 25 (stub GoTrue Admin API, deployment-wide spend cap).
### Changed
- Non-local database connections default to TLS (`sslmode=require`) unless set explicitly.
- Expired demo sandboxes are unreachable even before cleanup runs. Demo visitors can no longer create permanent organizations through onboarding.
- n8n executor trigger renamed from "Every minute" to "Poll for jobs"; workflow notes state their schedule and profile.
- `docs/deployment.md` rewritten as a runbook (guarded migrations, Supabase Auth, Vercel, n8n profiles, smoke tests, rollback); `docs/next-phase-hosted-preview.md` updated.
### Fixed
- Docs claimed `OPENAI_ORG_DAILY_BUDGET` was enforced; the app never reads it (per-org budgets live in AI agent settings). Now documented as unused.
### Fixed (PR #2 review)
- **Concurrent AI requests could exceed the deployment-wide spend cap.** The cap was checked against usage recorded after earlier calls finished, so parallel requests all passed. Replaced by an atomic spend ledger (`private.ai_spend_days` / `private.ai_spend_reservations`, migration `20261203000100`):
  - every paid request (each agent round including tool rounds, query and indexing embeddings, jobs, live evals) reserves its worst-case cost in an independently committed transaction before it is sent, then settles to the reported usage;
  - 4xx rejections are released; timeouts, 5xx and abandoned reservations stay charged;
  - unpriced models and ledger errors fail closed;
  - `maxRetries: 0` on the OpenAI client;
  - one tool call per round; tool results truncated to 8,000 bytes.
  - Query embeddings were previously not counted at all.
- **Live evals admitted a case without bounding it.** The first case always ran, and the largest earlier case was used as the next case's bound. Each case's conservative upper bound (input, max output, all tool rounds, embeddings) is now reserved before it runs, the first case included. Cases that do not fit are rejected; missing pricing stops the run.
- Deployment safety audit:
  - Destructive DB tooling and direct `auth.users` writes now also refuse a server that fingerprints as hosted Supabase (Supabase roles or `auth.schema_migrations`), even when its URL looks local (tunnel, alias, CNAME).
  - A Supavisor `<role>.<project-ref>` user name is classified as Supabase on any host.
  - Demo sandboxes count playground and draft AI turns against their quota, and a sandbox reset no longer refills it.
- Tests:
  - unit 150 → 175;
  - integration 25 → 37 (parallel turns and reservations against the cap, multi-round refusal, reconciliation, hosted alias guard, demo isolation and quota);
  - SQL policy 3 → 4 files (ledger is service-role only).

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
