# Changelog

All notable changes to this project. Format: Keep a Changelog. Dates are Asia/Dubai.

## [Unreleased] — per-clinic AI budgets (commercial billing PR 1)
### Added
- Per-organization AI budgets on the existing spend ledger (migration `20261207000100_ai_org_budgets`, `docs/commercial-ai-billing.md`). Each paid OpenAI request is reserved in ONE transaction against both the clinic's billing period and the deployment-wide day. If either refuses, nothing is charged and nothing is sent.
  - Settlement charges the reservation's own period and day, even after a boundary.
  - In-flight requests settle after a clinic is paused.
  - Every refusal hands the conversation to staff with the standard customer reply, never a mock answer. The staff UI shows the precise reason.
- The ledger now re-checks, independently of the caller, that the organization exists, is not archived, is not a demo sandbox and is on `LIVE_AI_ORGANIZATION_IDS`. A forged or wrong id is refused before anything is reserved.
- Platform kill switch (`private.ai_platform_controls`) and per-clinic pause, both audited.
- Per-clinic rate limit on paid requests (`AI_ORG_LIVE_REQUESTS_PER_MINUTE`, default 60), enforced in the ledger.
- Allocations are an append-only adjustment ledger (allocation, increase, decrease, top-up, correction) with idempotency keys: duplicates, including concurrent ones, apply once (concurrent identical period openings replay the committed one instead of reporting an overlap); reusing a key for a different change (organization, amount or billing dates) is refused.
- A reservation, and a period-level audit entry, can only reference its own organization's billing period (composite FKs).
- An urgent message always gets the fixed emergency guidance (998 / nearest emergency department), even when a spend or budget limit blocks AI replies; no model call is made. Reservations that exist before the migration are marked `pre_budget` and still expire and settle normally.
- 80 % / 90 % / 100 % in-app notices to OWNER and ADMIN.
- "AI allowance" card for OWNER/ADMIN on the AI agent page: percentage used and remaining, period, status. No USD shown. EN/AR RTL, accessible progress bar. A period that has ended without a successor is shown as ended, with nothing available (the ledger refuses requests then).
- Operator CLI `pnpm ai:budget`, which refuses non-local databases without `CONFIRM_HOSTED_LEDGER_WRITE=<host>`. "Non-local" also covers a hosted project behind a localhost tunnel or alias: the CLI checks the server fingerprint as `scripts/db.ts` does, and refuses a server it cannot identify.
### Changed
- Per-clinic AI cost (AI page KPI, analytics) is read from the ledger instead of `ai_usage_events`, which closes the two per-clinic reporting gaps for money. `ai_usage_events` stays the token activity log.
- A live organization now also needs an ACTIVE billing period with an allowance. No organization is live in the hosted preview, so nothing changes there.
- The draft-reply API and the playground report the precise limit reason.
### Tests
- New `tests/integration/ai-org-budget.test.ts` (16 cases), `supabase/tests/06_ai_org_budgets.sql` and `tests/unit/ai-budget-rules.test.ts`.
  - One case runs 8 truly parallel reservations on separate connections. A deliberately racy read-then-write version admits 8 of 8 and fails it.
  - Removing the allowance condition fails 4 cases.
- Existing spend suites grant their seeded clinics an allowance in setup, and their assertions are unchanged. `03_ai_spend_ledger.sql` gives its fixture reservation a billing period, as the new invariant requires.
- `embedding-spend-ledger` also asserts each billed call reaches the clinic's period, usage report and analytics cost.

## [Unreleased] — live AI showcase guard and n8n verification
### Security
- Private showcase hardening (`scripts/sql/showcase-conversion.sql`, `features/conversations/widget.ts`). The conversion of a sandbox into the private showcase now:
  - revokes every pending invitation of the sandbox;
  - refuses to run if the sandbox has a member other than the visitor and the passwordless synthetic staff, or a channel connection a webhook could route to;
  - suspends the retained synthetic staff memberships and deletes their app sessions, and deletes every widget session;
  - marks the organization `privateShowcase`, which closes the anonymous widget (`/widget/<slug>` and `/api/chat/*` answer 404) immediately, before live AI is activated;
  - checks as postconditions that the email-confirmed owner is the only ACTIVE member and that no invitation is pending.
  - locks `organization_memberships` and `organization_invitations` against writes before its checks. Without this, a request the visitor started just before could commit after the conversion: a new pending invitation, or a re-activated staff membership (both reproduced in a test).
  - `tests/integration/showcase-conversion.test.ts` grows from 11 to 21 cases, including requests that race the conversion and direct database access through the Data API roles. Not run on the preview.
- The anonymous website chat widget is refused for organizations listed in `LIVE_AI_ORGANIZATION_IDS`. Before this, `/api/chat/session` accepted any non-demo organization by slug (slugs and the `Origin` header are not secrets), so an anonymous visitor could have consumed a live organization's AI budget once live AI is enabled.
  - Opening a session answers `404 Clinic not found`, the same answer as for an unknown clinic.
  - A chat session opened before the organization was authorized stops working (`401`).
  - Implemented in `features/conversations/widget.ts`; tested by three new cases in `tests/integration/live-ai-access.test.ts`.
  - Live AI was never enabled on the preview, so this gap was never exploitable there.
- `/api/internal/messages` and `/api/internal/events` refuse organizations in `LIVE_AI_ORGANIZATION_IDS` with `404 Organization not found`, the answer for an unknown or forged id. Both take the organization id from the signed body, and n8n WF01 forwards it from its own webhook caller. Without this, a holder of the shared integration secret, or of a WF01 webhook credential, could aim live AI or live re-embedding at a private showcase.
  - Shared check `isLiveAiOrganization` in `features/ai-agent/live-access.ts`, also used by the widget.
  - Four new cases in `tests/integration/live-ai-access.test.ts`; the two refusal cases fail without the fix.
  - Found in a security review of every route into the AI (`docs/live-ai-and-n8n-verification.md` §3.1).
### Fixed
- `scripts/n8n-e2e-verify.mjs` (Codex review, two P2 findings):
  - The spawned n8n is now stopped on every path: success, startup timeout, exception, and SIGINT/SIGTERM/SIGHUP. It runs as a process group that is awaited until empty, and every imported workflow is unpublished. The stage fails unless both are confirmed.
  - A workflow counts as verified only with a successful finished execution in n8n's own log within the run window and the 120 s execution deadline, and with no failed, crashed, unfinished or over-deadline execution. WF04 and WF10 are checked explicitly, missing required checks fail the stage, and an empty report never passes.
  - New `scripts/n8n-verify-evidence.mjs` (pure rules) and `scripts/n8n-process.mjs` (process-group lifecycle), with 25 unit tests.
  - Codex re-review (P2): once the n8n leader had exited, the stop loop raced an already-resolved promise and busy-looped for the grace period, starving timers and signal handlers. It now sleeps between scans; a regression test with a real surviving subprocess checks that timers keep running.
  - Codex re-review (P2): a signal during a CLI call (credential or workflow import, publish, `execute`) left that CLI process group running after the verifier exited. CLI groups are now tracked and stopped by cleanup (new required check *n8n CLI process groups stopped*). Once cleanup starts, the stage cannot start another CLI call, so nothing is imported or published while cleanup unpublishes. Reproduced with a hanging stand-in CLI and SIGINT: before the fix the CLI and its subprocess kept running; after it, both are gone.
  - Codex re-review (P2): a signal during the stage's own final n8n shutdown made cleanup skip that pending shutdown, because the handle was already cleared, and could exit before its SIGKILL escalation. Every caller now awaits one shared shutdown per process group (`stopProcessGroupOnce`). In a reproduction with a SIGTERM-resistant tree, 2 processes were still alive when cleanup returned before the fix and 0 after it.
  - Fault injection against the real n8n (startup timeout, exception after start, SIGINT) left no process and no published workflow.
  - Final real run on the merged code (`52d090d`: the fully reviewed verifier plus the PR #9 indexer fix, freshly reset local database): contract 36/36, n8n 40/40, all 12 workflows with a successful finished execution in n8n's own log (57 in total, 0 failed), no process and no published workflow left.
### Added
- `tests/integration/embedding-spend-ledger.test.ts` (6 cases): every billed knowledge-base embedding call is in the authoritative spend ledger, including concurrent duplicate jobs, results discarded after an edit or unpublish, a job that gives up, a document deleted mid-call and a failed chunk write. The last two are known gaps of the per-clinic usage log (`docs/live-ai-and-n8n-verification.md` §8).
- `scripts/n8n-e2e-verify.mjs`: local, isolated verification of all 12 n8n workflows against a local ClinicFlow. It covers machine authentication, executor ownership, the claim/execute/complete contract, retries, dead-letter, idempotency, duplicate delivery, tenant isolation, and real n8n-triggered executions. It refuses a non-local database.
- `scripts/sql/showcase-conversion.sql`: guarded, all-or-nothing conversion of one fresh sandbox into the private showcase. `tests/integration/showcase-conversion.test.ts` (11 cases) rehearses it locally and checks the guards, survival of expired-sandbox cleanup, refusal of sandbox reset, removal of the visitor, the owner as the only OWNER, and the live-AI gate. Not run on the preview.
- `docs/live-ai-and-n8n-verification.md`: what was verified on 2026-12-04, plus:
  - OpenAI dashboard and key-handling steps;
  - the private showcase-organization design;
  - the n8n results;
  - the plan for rotating the two machine secrets;
  - a scheduler-run record proposal (not implemented);
  - the owner's remaining manual steps.

## [Unreleased] — authoritative automation executors
### Fixed
- A workflow whose n8n counterpart never claims jobs could be switched to the `N8N` executor, which left its jobs `PENDING` forever. `N8N` is now allowed only for the job-claiming workflows (WF02, WF03, WF05, WF07, WF08, WF11, WF12). The scheduler-trigger workflows (WF04, WF06, WF09, WF10, internal `system_retention`) and the inbound-webhook workflow WF01 are built-in only.
  - `PATCH /api/automations/[id]` returns `422 VALIDATION_FAILED` with a workflow-specific message (scheduler trigger vs. inbound webhook orchestration). The check runs on the locked workflow row before anything is written. Business logic moved to `features/automations/workflow-settings.ts`; policy in `features/automations/executor-policy.ts`.
  - New migration `20261205000100_automation_executor_policy`: trigger `app.enforce_workflow_executor()` closes the other write path (OWNER/ADMIN updates through the Supabase Data API under RLS). It rejects only a transition into `N8N`, so existing misconfigured rows can still be edited and switched back. It does not modify data.
  - `enqueueJob` always stamps jobs of built-in-only workflows `BUILT_IN`, so a legacy misconfigured row strands no new jobs; a manual retry (`retryJob`) re-stamps an `N8N` dead letter of such a workflow `BUILT_IN` (Codex review finding).
  - Automations UI: the n8n option is disabled for these workflows with an English/Arabic explanation, a misconfigured row is flagged and can be switched back to Built-in, and a legend separates n8n orchestration from authoritative job execution.
### Added
- `tests/unit/executor-policy.test.ts`: the policy, `effectiveExecutor`, and every generated n8n workflow classified by the endpoint it calls.
- `tests/integration/automation-executor-policy.test.ts`: route-level tests through the real handler, auth context, RLS and database: rejected changes leave the workflow, its jobs, the audit log and execution history unchanged; OWNER/ADMIN allowed; unauthenticated 401, VIEWER/MANAGER 403, cross-tenant and forged org cookie 404; legacy remediation; trigger list parity.
- `supabase/tests/05_automation_executor_policy.sql`: trigger behaviour for service role and an OWNER under RLS.
- `n8n/README.md`: the four n8n roles and a remediation procedure for workflows already set to n8n.

## [Unreleased] — knowledge-base indexing under concurrency
### Fixed
- `knowledge_index` (`features/knowledge-base/indexing.ts`) is now safe under concurrent jobs, retries and edits. Before, two jobs for one document collided on `knowledge_chunks` (`23505`), and a document edited or unpublished while it was being embedded was written back from stale content and marked `INDEXED`. The two jobs come from the publish event and the scheduler's stale scan, run at the same time by a concurrent executor such as n8n; the collision was found in the local n8n verification.
  - Embedding runs without a lock. The write runs under the document's row lock (`select … for update`, the lock the editor already takes), so the writers of one document are serialized.
  - Under the lock the document is read again:
    - unpublished meanwhile → all chunks deactivated, `NOT_INDEXED`;
    - content or version changed → stale vectors discarded and the new content embedded, at most 3 times, then the job fails and retries with the previous index untouched;
    - index already current → nothing is rewritten.
  - A retry that finds the index current makes no embedding call, so no duplicate paid embedding. A paid embedding whose vectors are discarded is still recorded in `ai_usage_events`.
  - Every write is one transaction, so a failure leaves the previous index, never a partial one.
  - No migration, no schema change.
### Added
- `tests/integration/knowledge-index-concurrency.test.ts` (9 cases). Before the fix, 7 of them failed, the first with `23505`. They cover:
  - 8 concurrent jobs released at the same moment;
  - an idempotent retry with no re-embedding;
  - an edit and re-publish during embedding;
  - a move to draft or an archive during embedding;
  - repeated edits (give up, previous index untouched, retry converges);
  - a provider failure;
  - a write that fails halfway (rolled back);
  - 5 rounds of interleaved jobs and edits, where the index is always one version's complete chunk set and converges once the edits stop.

## [Unreleased] — portfolio presentation (documentation only)
### Added
- `docs/capabilities.md`: every demonstrated capability with its evidence level: live on the preview, CI-tested, simulated, or implemented but not live-tested.
### Changed
- `README.md` rewritten for portfolio presentation:
  - live demo and a guided tour;
  - screenshots from production;
  - a capability/evidence summary;
  - the deployed architecture;
  - quality figures and known limitations.
- `docs/portfolio-case-study.md` rewritten as a technical case study, including the deployment and its outcome.
- `docs/architecture.md`: the deployment topology now shows the hosted preview as deployed.
- Status lines updated in `docs/deployment.md`, `docs/next-phase-hosted-preview.md`, `docs/production-readiness.md`, `docs/demo-guide.md` and `docs/interview-demo.md`.
- No application code changed.

## [0.5.0] — 2026-12-03 — hosted preview preparation, session security and AI model migration (PR #3, merged as `f42948f`; **deployed** as a hosted portfolio demonstration)
### Deployed
- **Live URL:** https://clinicflow-ai-azure.vercel.app
- **Hosting:** Vercel Hobby `fra1`, Supabase Free.
- **Mode:** mock AI, external messaging disabled, synthetic data only.
- **Production deployments:**
  - `dpl_BmUhEob1PdndtoJTZMgQr6mYJsqS` (`f42948f`);
  - after the docs merge (PR #4, `efb8206`): `dpl_E4hKqg3Wm7kQuBdaW4yaaTQzXBuZ`. Its post-merge CI was green and the smoke suite passed 12/12.
- **Evidence (PR #4):** `docs/hosted-preview-evidence.md` and `docs/screenshots/hosted/`:
  - 10/10 hosted migrations;
  - RLS forced on all 55 tables;
  - remote smoke 12/12 and live QA 21/21;
  - sandbox expiry and cleanup verified on the live database.
- **Known limitations:** Node.js 26.x runtime, extensions in `public`, the first daily cron run still to be observed, Supabase Auth email flows not live-tested, and external integrations simulated.

### Added
- `docs/hosted-preview-v0.5.0.md`: step-by-step owner guide for Supabase Free, Vercel Hobby (`*.vercel.app`), OpenAI with $5 prepaid credits (no auto-recharge), no hosted n8n (optional local n8n with the `minimal` profile), mock email. Covers:
  - the AI model configuration and official pricing references;
  - budget safety requirements;
  - Supabase setup, connection pooling and auth redirects;
  - safe hosted migrations and the Vercel variables;
  - remote smoke tests, demo-session verification and rollback.
- **Verified pricing registry** `MODEL_PRICING` (`lib/openai/client.ts`). Each entry records the verification date (2026-12-03) and its official OpenAI sources:
  - `gpt-5.4-mini`: $0.75 / $0.075 cached / $4.50 per 1M input / cached input / output tokens;
  - `text-embedding-3-small`: $0.02 per 1M.
- `DEPRECATED_MODELS` (`gpt-5-mini` and `gpt-5-mini-2025-08-07`, shutdown 2026-12-11).
- `gpt-6.1-terra` is recorded as a future evaluation candidate. It is not enabled and not priced.
- **Live-access gate** (`features/ai-agent/live-access.ts`): live AI requires an API key **and** the organization in `LIVE_AI_ORGANIZATION_IDS`, and is never granted to a demo sandbox. Anonymous visitors always get the mock. The assistant, knowledge search, indexing and the scheduler all use the same decision.
- **Embedding spaces:** migration `20261204000100_knowledge_embedding_space.sql` records provider, model, dimensions and version on every knowledge chunk, with a check constraint and backfill.
  - Retrieval only compares vectors within the querying provider's space, so mock vectors are never treated as OpenAI vectors.
  - On a provider switch, the scheduler re-indexes stale documents through idempotent jobs (`features/knowledge-base/rebuild.ts`).
  - Each document's chunks are swapped in one transaction.
- `pnpm kb:verify`: a retrieval-quality check on the synthetic knowledge base. It runs 9 EN/AR questions and checks top-3 hit rate, vector-only results for OpenAI, no stale documents and no leaked drafts.
- `pnpm ai:spend-check` (`scripts/live-spend-check.ts`): fires parallel tiny requests under a temporary cap and checks the spend ledger against the usage OpenAI reports.
  - Default cap $0.005; with `gpt-5.4-mini`, 3 of 8 requests fit.
  - Local database only; `--fake` mode; live mode needs `LIVE_SPEND_CHECK_CONFIRM=yes`.
  - Integration-tested with a fake provider; **not yet run against OpenAI**.
- The AI agent page shows a warning badge when the configured live model is refused. `/api/health` and `/api/integrations/health` report the model and its pricing status.
### Changed
- Default `OPENAI_MODEL`: `gpt-5-mini` → `gpt-5.4-mini`. A deprecated or unpriced model is refused before any request and reservation; the conversation is handed over, with no silent fallback.
- Spend reservations:
  - price input at the uncached rate;
  - count reasoning tokens once, inside `output_tokens`;
  - reserve every permitted SDK attempt (`OPENAI_SDK_MAX_RETRIES`, currently 0);
  - reserve each tool round and each embedding request separately.
- Default deployment-wide daily cap `OPENAI_DAILY_SPEND_CAP_USD`: 2 → **0.5**. Default live eval budget `EVAL_MAX_USD`: 0.25 → **1**. The eval cost shape includes attempts per request.
- Documentation no longer claims that prepaid credits or OpenAI's hard limit are an instantaneous cutoff. They are backstops behind the app's own reservation ledger.
### Fixed
- In demo mode, a missing `APP_SESSION_SECRET` fell back to the published dev-only secret even on a hosted database, which would have allowed forged sessions on a preview. The fallback is now local-only; a hosted database needs a secret of at least 32 characters.
- PR #3 review (Codex):
  - `liveAccessFor` now reads the organization under the caller's own role instead of elevating to the service role, so RLS membership checks stay in force.
  - Knowledge rebuild jobs are keyed by the document's current index generation, so a space used before (mock → OpenAI → mock → OpenAI) can be rebuilt again.
  - `ai:spend-check` no longer passes when admitted calls fail or report no usage.
- Concurrent bookings for one slot could intermittently surface a raw PostgreSQL deadlock (40P01) instead of `SLOT_UNAVAILABLE`. Both outcomes of a conflicting write now map to `SLOT_UNAVAILABLE` (booking and reschedule). The concurrency test now runs three rounds.
### Tests
- unit 175 → 190; integration 37 → 52; SQL policy tests 4 → 5; evals 63/63 (mock); E2E 72/72; smoke 12/12 against a local production build; hosted-migration rehearsal 10/10.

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
