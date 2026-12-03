# Tasks

Status legend: ✅ done & verified · 🟡 implemented, not live-tested / partial · ⬜ not done

## Foundation & platform
- ✅ Next.js 16 + TS strict + Tailwind v4 + Radix design system, brand assets, dark mode
- ✅ App shell (collapsible sidebar, top bar, org switcher, command palette, notifications, mobile drawer)
- ✅ Env validation per mode; demo-safe defaults
- ✅ Landing page with SEO (metadata, OG, JSON-LD, sitemap, robots)

## Data, auth, tenancy
- ✅ 8 migrations, RLS on every table, composite tenant FKs, generated types
- ✅ Local auth (register/verify/login/reset/logout, revocable sessions) + dev mailbox
- 🟡 Supabase Auth path (implemented, not live-tested)
- ✅ Invitations, roles, permission matrix, 8-step onboarding
- ✅ Isolated expiring demo sandboxes with quotas, reset, cleanup

## CRM & services
- ✅ Leads table/Kanban, detail, stage history, notes, tags, follow-ups, assignment, archive
- ✅ Explainable scoring + audited overrides
- ✅ Contacts, consent preferences/history, duplicate detection, confirmed merge, POST /api/contacts
- ✅ CSV import (preview → commit) and formula-safe export
- ✅ Services CRUD (AED fils, approval/publish flags)

## Scheduling
- ✅ Availability engine (hours, breaks, holidays, time off, buffers, notice, horizon)
- ✅ Book / reschedule / cancel / status transitions; exclusion constraint; concurrency tests
- ✅ Calendar day/week/month/agenda

## Conversations & AI
- ✅ Omnichannel inbox, notes, templates, AI drafts, assignment, resolve/reopen, handover lifecycle, ownership lock
- ✅ Website widget (iframe + embed script, scoped tokens, origin allowlist, rate limits)
- ✅ WhatsApp/email/social simulators through the real pipeline
- ✅ Flow Assistant: safety policy, tools, pending-action confirmation, mock provider; 63/63 evals
- 🟡 OpenAI Responses API provider + embeddings (not live-tested)
- ✅ Knowledge base workflow, versions, indexing, retrieval preview
- ⬜ Supabase Realtime in UI (polling used)

## Automation & integrations
- ✅ Outbox, leased job queue, backoff, dead-letter, manual retry, execution history, 15 handlers
- ✅ Retention purge job
- ✅ 12 n8n workflows: validated, imported into n8n 2.49.9, 11 executed against the app
- ✅ WF01 n8n executed end to end against the app with a local demo credential (8/8 checks)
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
- ✅ CI executed on GitHub (main and dev branch green; action SHAs verified) · ⬜ deployment (documented only)
- ⬜ Default branch → `main` (repository-settings change by the owner)

## Resume point
v0.3.0 merged to `main` (PR #1). Next phase — hosted production preview (Supabase, Vercel, live OpenAI with synthetic data, hosted n8n): plan, authorization gates, env vars, migration commands, costs, deployment sequence, smoke tests and rollback in [`docs/next-phase-hosted-preview.md`](docs/next-phase-hosted-preview.md). Nothing is provisioned until the owner approves each gate. Still open: set `main` as the default branch.
