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
- ✅ Website widget (iframe + embed script, scoped tokens, origin allowlist, rate limits)
- ✅ WhatsApp/email/social simulators through the real pipeline
- ✅ Flow Assistant: safety policy, tools, pending-action confirmation, mock provider; 63/63 evals
- 🟡 OpenAI Responses API provider + embeddings (not live-tested)
- ✅ Deployment-wide live spend cap (`OPENAI_DAILY_SPEND_CAP_USD`) enforced by atomic worst-case reservations shared by responses, tool rounds, embeddings, jobs and evals; concurrency-tested with parallel turns and reservations (fake live provider; **not live-tested against OpenAI**)
- ✅ Live evals reserve a conservative per-case upper bound before every case (first included); fail-closed paths verified offline; default eval budget $1
- ✅ v0.5.0 model migration: default `gpt-5.4-mini` + `text-embedding-3-small` with a verified pricing registry (dates + official sources); deprecated `gpt-5-mini` and unpriced models fail closed; uncached input pricing, reasoning tokens counted once, retries reserved per attempt; daily cap default $0.50 (regression- and concurrency-tested offline; **gpt-5.4-mini not live-tested**)
- ✅ Live AI only for organizations in `LIVE_AI_ORGANIZATION_IDS`, never for demo sandboxes; mock fully functional without a key
- ✅ Knowledge embedding spaces (provider, model, dimensions, version): no cross-space retrieval, automatic re-index on provider switch, `pnpm kb:verify` retrieval check (mock verified; OpenAI run pending a key)
- ✅ Knowledge base workflow, versions, indexing, retrieval preview
- ⬜ Supabase Realtime in UI (polling used)

## Automation & integrations
- ✅ Outbox, leased job queue, backoff, dead-letter, manual retry, execution history, 15 handlers
- ✅ Retention purge job
- ✅ 12 n8n workflows: validated, imported into n8n 2.49.9, 11 executed against the app
- ✅ WF01 n8n executed end to end against the app with a local demo credential (8/8 checks)
- ✅ n8n schedule profiles (standard/preview/minimal) with executions-per-month budget check
- 🟡 Docker Compose n8n stack not run (no Docker daemon); no hosted n8n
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
- ✅ CI executed on GitHub (main and dev branch green; action SHAs verified); v0.4.0 merged to `main` (`499a3ad`), post-merge CI green · ⬜ deployment (v0.5.0 setup guide + tooling ready, nothing provisioned)
- ✅ Session secret required on a hosted database (no dev fallback outside local)
- 🟡 `pnpm ai:spend-check` live spend-control check (fake-provider tested; live run pending an OpenAI key)
- ✅ Non-destructive smoke suite (`pnpm test:smoke`), verified against a local production build; Vercel config (`vercel.json`, `maxDuration`, TLS default); build verified without env vars
- ✅ Default branch → `main` (changed by the owner)

## Resume point
v0.4.0 is merged to `main` (merge commit `499a3ad`, PR #2; post-merge CI green). v0.5.0 is in PR #3 ("Hosted preview preparation, session security and AI model migration"), not merged:
- the hosted-preview setup guide [`docs/hosted-preview-v0.5.0.md`](docs/hosted-preview-v0.5.0.md) (Supabase Free, Vercel Hobby, OpenAI $5 without auto-recharge, no hosted n8n, mock email);
- the hosted session-secret guard;
- the `gpt-5.4-mini` migration, budget protection, live-access gate and embedding spaces;
- `pnpm ai:spend-check` and `pnpm kb:verify`.

**Nothing is provisioned or deployed.** Next steps for the owner:
1. Review and merge PR #3.
2. Follow the guide §4–§7 to deploy with the mock AI and verify it.
3. Then follow §10: configure the OpenAI project, run the live spend check, rebuild and verify the knowledge index, run the capped live evals, and authorize one organization.
4. Record the results in `docs/testing.md`.
