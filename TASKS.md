# Tasks

Status legend: ✅ done & verified · 🟡 implemented, not live-tested / partial · ⬜ not done

## Foundation & platform
- ✅ Next.js 16 + TS strict + Tailwind v4 + Radix design system, brand assets, dark mode
- ✅ App shell (collapsible sidebar, top bar, org switcher, command palette, notifications, mobile drawer)
- ✅ Env validation per mode; demo-safe defaults
- ✅ Landing page with SEO (metadata, OG, JSON-LD, sitemap, robots)

## Data, auth, tenancy
- ✅ 10 migrations, RLS on every table, composite tenant FKs, generated types
- ✅ Local auth (register/verify/login/reset/logout, revocable sessions) + dev mailbox
- 🟡 Supabase Auth path: sign-in/up, `/auth/callback`, recovery, proxy session refresh, profile bootstrap (implemented, not live-tested)
- ✅ Identity layer: users created/deleted only via local shim or Supabase Auth Admin API (stub-GoTrue integration tests); hosted DB tooling guards; `db:push:hosted` / `db:rehearse:hosted` (rehearsal verified locally with Supabase CLI 3.2.0)
- ✅ Invitations, roles, permission matrix, 8-step onboarding
- ✅ Isolated expiring demo sandboxes with quotas, reset, cleanup; expired sandboxes unreachable before cleanup; demo visitors cannot create permanent orgs

## CRM & services
- ✅ Leads table/Kanban, detail, stage history, notes, tags, follow-ups, assignment, archive
- ✅ Explainable scoring + audited overrides
- ✅ Contacts, consent preferences/history, duplicate detection, confirmed merge, POST /api/contacts
- ✅ CSV import (preview → commit) and formula-safe export
- ✅ Services CRUD (AED fils, approval/publish flags)

## Scheduling
- ✅ Availability engine (hours, breaks, holidays, time off, buffers, notice, horizon)
- ✅ Book / reschedule / cancel / status transitions; exclusion constraint; concurrency tests (a PostgreSQL deadlock between concurrent writers now maps to `SLOT_UNAVAILABLE`, v0.5.0)
- ✅ Calendar day/week/month/agenda

## Conversations & AI
- ✅ Omnichannel inbox, notes, templates, AI drafts, assignment, resolve/reopen, handover lifecycle, ownership lock
- ✅ Website widget (iframe + embed script, scoped tokens, origin allowlist, rate limits); refused for live-AI organizations, so anonymous visitors cannot spend a live budget. The machine-ingestion endpoints refuse body-supplied live-AI organization ids too (security review 2026-12-04).
- ✅ WhatsApp/email/social simulators through the real pipeline
- ✅ Flow Assistant: safety policy, tools, pending-action confirmation, mock provider; 63/63 evals
- 🟡 OpenAI Responses API provider + embeddings (not live-tested)
- ✅ Deployment-wide live spend cap (`OPENAI_DAILY_SPEND_CAP_USD`) enforced by atomic worst-case reservations shared by responses, tool rounds, embeddings, jobs and evals; concurrency-tested with parallel turns and reservations (fake live provider; **not live-tested against OpenAI**)
- ✅ Live evals reserve a conservative per-case upper bound before every case (first included); fail-closed paths verified offline; default eval budget $1
- ✅ v0.5.0 model migration: default `gpt-5.4-mini` + `text-embedding-3-small` with a verified pricing registry (dates + official sources); deprecated `gpt-5-mini` and unpriced models fail closed; uncached input pricing, reasoning tokens counted once, retries reserved per attempt; daily cap default $0.50 (regression- and concurrency-tested offline; **gpt-5.4-mini not live-tested**)
- ✅ Live AI only for organizations in `LIVE_AI_ORGANIZATION_IDS`, never for demo sandboxes; mock fully functional without a key
- 🟡 Per-clinic AI budgets (commercial billing PR 1, `docs/commercial-ai-billing.md`): billing periods, allowance + day cap in one atomic reservation, kill switch, per-clinic pause and rate limit, idempotent audited adjustments, 80/90/100 % notices, ledger-based per-clinic reporting, allowance card (EN/AR). Tested locally with a fake provider; hosted migration path rehearsed with the Supabase CLI; migration **not applied to the hosted DB** (owner checklist in `docs/commercial-ai-billing.md` §6); live AI still off
- ⬜ Commercial billing PR 2–5: subscriptions + platform-admin dashboard, clinic billing + manual invoices, payment provider (after selection and approval), commercial channel authorization (after compliance assessment)
- ✅ Knowledge embedding spaces (provider, model, dimensions, version): no cross-space retrieval, automatic re-index on provider switch, `pnpm kb:verify` retrieval check (mock verified; OpenAI run pending a key)
- ✅ Knowledge base workflow, versions, indexing, retrieval preview
- ⬜ Supabase Realtime in UI (polling used)

## Automation & integrations
- ✅ Outbox, leased job queue, backoff, dead-letter, manual retry, execution history, 15 handlers
- ✅ Retention purge job
- ✅ 12 n8n workflows: validated, imported and published in a local n8n 2.49.9, and all 12 executed against a local ClinicFlow (2026-12-04 final run: contract 36/36, n8n 40/40 with per-workflow execution evidence; cleanup verified under fault injection, [`docs/live-ai-and-n8n-verification.md`](docs/live-ai-and-n8n-verification.md) §4)
- ✅ WF01 n8n executed end to end against the app with a local demo credential (8/8 checks)
- ✅ n8n schedule profiles (standard/preview/minimal) with executions-per-month budget check
- ✅ Authoritative executor policy: scheduler-trigger (WF04/06/09/10, retention) and inbound-webhook (WF01) workflows are built-in only (API guard, DB trigger, enqueue stamping, UI); n8n executor only for WF02/03/05/07/08/11/12
- 🟡 Executor-policy remediation on the hosted database not run (detection query documented in `n8n/README.md`; needs operator authorization)
- 🟡 Docker Compose n8n stack not run (no Docker daemon; the same pinned 2.49.9 was run from npm); no hosted n8n
- ✅ Concurrent `knowledge_index` jobs for the same document collided once (`23505`) and succeeded on retry (found in the n8n run, pre-existing). Fixed by [Yasi19960923/Clinicflow-AI#9](https://github.com/Yasi19960923/Clinicflow-AI/pull/9), merged 2026-12-04 (document row lock, re-check under the lock, no re-embedding of a current index; 9 integration tests).
- 🟡 WhatsApp Cloud API live sending/webhooks, Resend, Google Calendar adapter, social webhooks, REST CRM (not live-tested)
- ⬜ Google Calendar OAuth connect flow; HubSpot/Zoho connectors

## Insights, settings, privacy
- ✅ Dashboard + analytics with metric definitions, filters, CSV export, print
- ✅ Settings (org/booking, branches/hours, team, roles, providers, integrations, templates, retention, export/erasure, audit, mock outbox)
- ✅ Complete Arabic UI with RTL (all dashboard pages, forms, errors, notifications) — parity unit test + E2E on desktop and mobile

## Quality & delivery
- ✅ Unit/security 100, SQL 3 files, integration 18, evals 63, E2E 63 (incl. axe EN/AR, RTL, CSP) — all passing
- ✅ Nonce-based CSP (proxy.ts); WCAG 2.1 A/AA automated scan with 0 serious/critical
- ✅ CI workflow, templates, docs, screenshots, final audit
- ✅ CI executed on GitHub (main and dev branch green; action SHAs verified); v0.4.0 merged to `main` (`499a3ad`), post-merge CI green · ✅ v0.5.0 hosted preview deployed with the mock AI (https://clinicflow-ai-azure.vercel.app, `fra1`, `main` @ `f42948f`): smoke 12/12, live QA 21/21, sandbox expiry/cleanup verified — [`docs/hosted-preview-evidence.md`](docs/hosted-preview-evidence.md)
- ✅ Session secret required on a hosted database (no dev fallback outside local)
- 🟡 `pnpm ai:spend-check` live spend-control check (fake-provider tested; live run pending an OpenAI key)
- ✅ Non-destructive smoke suite (`pnpm test:smoke`), verified against a local production build; Vercel config (`vercel.json`, `maxDuration`, TLS default); build verified without env vars
- ✅ Default branch → `main` (changed by the owner)

## Resume point
**v0.5.0 is complete: a successfully deployed hosted portfolio demonstration.** Merged to `main` (merge commit `f42948f`, PR #3), with the deployment evidence merged in PR #4 (`efb8206`); post-merge CI is green. It is deployed as a hosted preview with the mock AI: https://clinicflow-ai-azure.vercel.app (Vercel Hobby `fra1`, Supabase Free, current production deployment `dpl_E4hKqg3Wm7kQuBdaW4yaaTQzXBuZ` from `efb8206`; first verified deployment `dpl_BmUhEob1PdndtoJTZMgQr6mYJsqS`). Evidence: [`docs/hosted-preview-evidence.md`](docs/hosted-preview-evidence.md).

Portfolio presentation: README, [case study](docs/portfolio-case-study.md), [capabilities and evidence](docs/capabilities.md) and [architecture](docs/architecture.md) were updated for the deployed preview (docs only).

Open items:
1. 🟡 First daily scheduler cron run: expired sandboxes were cleaned at 03:41 UTC on 2026-12-04 with no sandbox launch, which strongly indicates the cron ran (evidence §6). The Vercel request log was not retained (Hobby, 1 h), so the call itself was not directly observed.
2. 🟡 Live-test Supabase Auth email sign-up and password recovery with a team address (guide §7.2 step 6).
3. 🟡 Node.js 26.x runtime via `engines: >=22` (accepted limitation; pin `22.x` if a problem appears).
4. 🟡 Move `vector`, `btree_gist` and `pg_trgm` out of `public` (Supabase advisor WARN).
5. ⬜ Live AI. Readiness is recorded in [`docs/live-ai-and-n8n-verification.md`](docs/live-ai-and-n8n-verification.md). Verified so far: pricing, the offline spend controls, mock evals 63/63, and production sandboxes on the mock. Still blocked on the owner's manual steps:
   - the OpenAI key;
   - ✅ PR #8 (widget and machine-endpoint guards) merged and released 2026-12-05 (`5cd39a0`: CI green, production READY, smoke 12/12, sandboxes on the mock);
   - merging the showcase-hardening PR (invitations revoked, staff suspended, sessions and widget tokens invalidated, widget closed before activation, routable channels refused, concurrent membership and invitation writes serialized);
   - registering the owner's account, then approving the hardened showcase conversion (`scripts/sql/showcase-conversion.sql`);
   - repeating the authorization assessment on the deployed commit (no standalone Codex security review was performed);
   - explicit activation.
   - Known limitation: the per-clinic usage log misses two embedding cases (document deleted mid-call, failed chunk write); the authoritative spend ledger covers both (§8 of that document). The per-clinic budgets PR moves per-clinic money reporting onto the ledger.
   - With per-clinic budgets, activation also needs the budget migration applied to the hosted DB and a billing period with an allowance for the showcase (both separate approvals).
6. ⏸ n8n against the hosted preview: deferred by decision (n8n stays local and free; the production `CRON_SECRET` is never shared with n8n). A future connection needs dedicated, narrowly scoped credentials first (§5 of that document).
7. ⏸ Direct scheduler-run evidence: `private.scheduler_runs` proposal (§6), deferred by decision; needs separate approval for a migration.
