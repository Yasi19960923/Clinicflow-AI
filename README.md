<p align="center"><img src="public/brand/wordmark.svg" alt="ClinicFlow AI" width="280"></p>

<p align="center"><a href="https://github.com/Yasi19960923/Clinicflow-AI/actions/workflows/ci.yml"><img src="https://github.com/Yasi19960923/Clinicflow-AI/actions/workflows/ci.yml/badge.svg" alt="CI"></a></p>

<p align="center"><b>Connect. Automate. Convert.</b><br>AI-powered customer communication, CRM, appointment booking and workflow automation for clinics in the UAE.</p>

> **Portfolio project — synthetic data only.** "Nova Aesthetic Clinic" and every person, phone number, price and appointment in this repository are fictional. ClinicFlow AI is not affiliated with or endorsed by any real clinic and must not be used for real patient data without an independent regulatory, privacy, security and clinical assessment.

![Dashboard](docs/screenshots/dashboard.png)

| Inbox | AI playground | Website widget |
|---|---|---|
| ![Inbox](docs/screenshots/inbox.png) | ![AI playground](docs/screenshots/ai-agent-playground.png) | ![Widget](docs/screenshots/website-widget.png) |
| **CRM pipeline** | **Calendar** | **Arabic (RTL)** |
| ![Pipeline](docs/screenshots/crm-pipeline.png) | ![Calendar](docs/screenshots/calendar.png) | ![RTL](docs/screenshots/dashboard-arabic-rtl.png) |
| **Inbox (Arabic)** | **Pipeline (Arabic)** | **Mobile (Arabic)** |
| ![Inbox Arabic](docs/screenshots/inbox-arabic.png) | ![Pipeline Arabic](docs/screenshots/crm-pipeline-arabic.png) | ![Mobile Arabic](docs/screenshots/mobile-dashboard-arabic.png) |

**Quick links:** [architecture](docs/architecture.md) · [10-minute interview demo script](docs/interview-demo.md) · [demo guide](docs/demo-guide.md) · [test results](docs/testing.md) · [final audit](docs/final-audit.md)

## The problem
Aesthetic, dermatology and dental clinics receive inquiries around the clock on WhatsApp, the website, Instagram and email. Reception teams answer the same administrative questions (prices, hours, locations) all day, follow-ups get missed, no-shows are handled manually, and conversations are scattered across apps — while clinical questions must still reach qualified humans quickly.

## The solution
ClinicFlow AI is a multi-tenant workspace that:
- **answers administrative inquiries** with *Flow Assistant*, an AI assistant grounded in approved clinic knowledge, which books consultations only after an explicit customer "YES" and hands every clinical or urgent question to a human;
- **captures and qualifies leads** automatically into a CRM pipeline with an explainable engagement score;
- **books appointments** with a real availability engine and database-enforced double-booking protection;
- **automates follow-up**: confirmations, 24h/2h reminders, follow-up sequences, no-show recovery, failure recovery — as idempotent, retryable jobs runnable by a built-in executor or by **n8n**;
- **centralizes conversations** in a three-column omnichannel inbox with human takeover, internal notes, approved templates and AI drafts;
- **reports** on conversion, response times, AI resolution and automation health from real database records.

## Feature overview
| Area | What's implemented |
|---|---|
| Public site | Landing page (SEO, OG image, JSON-LD, sitemap/robots), privacy notice, fictional clinic demo site with the chat widget |
| Auth & tenancy | Local auth (bcrypt, verification, reset, revocable sessions) or Supabase Auth (implemented, not live-tested); invitations; 8-step onboarding; 8 roles; RLS on every table |
| Demo mode | Isolated, expiring per-visitor sandbox tenants with quotas; WhatsApp/email/social simulators; executable scenarios A–H |
| CRM | Leads table + Kanban, stage history, explainable scoring + audited overrides, notes, tags, follow-ups, duplicate detection, confirmed merge, CSV import with preview, formula-safe CSV export |
| Inbox | WhatsApp / website / email / Instagram / Facebook conversations, AI-vs-human ownership lock, handover lifecycle, notes, templates, AI drafts, assignment, resolve/reopen, polling-based live updates |
| AI agent | Deterministic safety policy (EN/AR), versioned system prompt, structured outputs, 15 scoped tools, mock + OpenAI Responses API providers, budgets, playground, usage/cost monitoring, 63-case eval suite |
| Knowledge base (RAG) | Draft → review → publish workflow, versions, chunking, pgvector + keyword retrieval, published-only & tenant-scoped, retrieval preview |
| Appointments | Availability (hours, breaks, holidays, time off, buffers, notice, horizon), day/week/month/agenda calendar, transactional book/reschedule/cancel, status history |
| Automation | Transactional outbox, durable job queue (SKIP LOCKED claims, leases, backoff+jitter, dead-letter, manual retry), 12 workflows with execution history, 12 importable n8n workflows |
| Integrations | WhatsApp Cloud API adapter + verified webhook, email (mock + Resend adapter), social (simulated), calendar (mock + Google adapter contract), CRM (mock + signed REST connector), integration states & encrypted secrets |
| Analytics | Dashboard KPIs and reports with explicit metric definitions, filters, CSV export, print view |
| Settings | Organization & booking rules, branch hours, team & roles, permission matrix, providers, integrations, templates, retention, data export/erasure, audit log, mock email outbox |

## Architecture
```mermaid
flowchart LR
  subgraph Channels
    WA[WhatsApp Cloud API / Simulator]
    WEB[Website chat widget]
    EM[Email / Social adapters]
  end
  subgraph App["Next.js modular monolith"]
    API[Route handlers<br/>Zod · authz · rate limits]
    PIPE[Inbound pipeline]
    AI[Flow Assistant<br/>safety policy → tools → provider]
    CRM[CRM / Booking / Inbox services]
    OUT[Outbox + job queue]
    WRK[Built-in executor]
  end
  DB[(PostgreSQL + pgvector<br/>RLS on every table)]
  N8N[n8n — separately hosted]
  LLM[OpenAI Responses API / mock]
  WA -->|signed webhook| API
  WEB --> API
  EM --> API
  API --> PIPE --> AI --> CRM
  AI <--> LLM
  CRM --> DB
  CRM --> OUT --> DB
  WRK -->|claim / execute| DB
  N8N -->|HMAC-signed internal API| API
```
More diagrams (sequence flows, data model, deployment) are in [`docs/architecture.md`](docs/architecture.md) and [`docs/database.md`](docs/database.md).

## Technology stack
Next.js 16 (App Router, React 19, Turbopack) · TypeScript (strict) · Tailwind CSS v4 + Radix UI primitives (shadcn-style) · Recharts · next-intl (English/Arabic, RTL) · PostgreSQL 16 + pgvector (Supabase-compatible migrations and RLS) · `postgres` driver · Zod 4 · OpenAI SDK (Responses API) · libphonenumber-js · Vitest · Playwright · n8n 2.49.9 (pinned) · GitHub Actions · Vercel-ready.

## Repository structure
```
app/                 routes: (marketing) (auth) (dashboard) widget/ api/
components/          ui primitives, layout shell, feature UI (crm, inbox, appointments, ai, …)
features/            business logic per domain (leads, appointments, conversations, ai-agent, knowledge-base, automations, analytics, demo, …)
integrations/        provider adapters (whatsapp, email, social, calendar, crm) with mocks
lib/                 db contexts, auth, api wrapper, security, permissions, env, i18n, observability, queue
messages/            en.json, ar.json
supabase/            migrations/, tests/ (SQL RLS tests), bootstrap/local-shim.sql (local only)
n8n/                 workflows/ (12 importable JSON), examples/, README.md
tests/               unit/, security/, integration/, e2e/, ai-evals/
scripts/             db tooling, worker, type generation, n8n generator, screenshots
docs/                architecture, database, API, security, privacy, testing, deployment, portfolio docs
```

## Local setup
Prerequisites: Node 22+, pnpm 10, PostgreSQL 16 with the `pgvector` extension (`postgresql-16-pgvector` on Debian/Ubuntu, or the `pgvector/pgvector:0.8.0-pg16` Docker image).

```bash
pnpm install --frozen-lockfile
```
```bash
cp .env.example .env.local   # defaults run fully in demo mode
```
```bash
pnpm db:reset                # creates the DB if needed, applies shim + migrations, loads synthetic seed
```
```bash
pnpm dev                     # http://localhost:3000
```

Demo access:
- **Public demo:** click **Launch Interactive Demo** on the landing page — you get your own isolated sandbox (owner role, expires after 4 hours).
- **Local seeded users** (local development only): `owner@nova-demo.example`, `admin@…`, `manager@…`, `reception@…`, `agent@…`, `clinician@…`, `marketer@…`, `viewer@nova-demo.example`, and `owner@crescent-demo.example` (second tenant). Password = `SEED_USER_PASSWORD` (see `.env.example`). Never use seeded credentials in a shared deployment.

### Database & Supabase
Migrations live in `supabase/migrations` and are Supabase-compatible (they rely on `auth.uid()` and the `authenticated` / `service_role` roles). Locally, `supabase/bootstrap/local-shim.sql` recreates that minimal subset on plain PostgreSQL. For a hosted Supabase project, apply migrations with `pnpm db:push:hosted` (pinned Supabase CLI; dry run by default) after rehearsing locally with `pnpm db:rehearse:hosted`. The local tooling (`db:migrate`, `db:reset`, `test:db`) refuses hosted Supabase URLs, and the app never writes Supabase's `auth` schema: users are managed through the Supabase Auth Admin API (`lib/auth/identity.ts`). See [`docs/deployment.md`](docs/deployment.md). The app connects with `DATABASE_URL` and runs every user request as `authenticated` with the user's JWT claims, exactly like PostgREST, so RLS is always enforced.

### Demo data
`pnpm db:reset` loads two fictional tenants: **Nova Aesthetic Clinic** (3 branches, 8 staff users, 8 providers, 10 services, 80 contacts, 100 leads, 40 conversations, ~157 messages, 60 appointments, 12 workflows with mixed executions, EN/AR knowledge base, pending handovers and follow-ups) and **Crescent Dental Studio** (small second tenant for isolation tests). Generation is deterministic (seeded PRNG) and relative to "now".

### n8n
See [`n8n/README.md`](n8n/README.md). `docker compose up -d` starts a pinned n8n locally; import the 12 workflows from `n8n/workflows`. Schedules are configurable per n8n plan (`--profile=standard|preview|minimal`, with an executions-per-month report). `node scripts/n8n-local-verify.mjs` verifies Workflow 01 end to end (header-auth webhook → signed internal API → pipeline) with a per-run demo credential. Without n8n, the built-in executor runs every workflow (`pnpm worker:run --loop`, the scheduler endpoint, or **Run due jobs now** in the Automation Center).

### WhatsApp
Demo mode uses the simulator (`/demo`), which builds Meta-shaped webhook payloads and runs them through the same parser and pipeline as `/api/webhooks/whatsapp`. To go live you need a verified Meta business, a WhatsApp Business Account, approved templates, `WHATSAPP_*` credentials, the webhook URL subscribed in Meta, the phone number ID saved in Settings → Integrations, and `LIVE_MESSAGING_ENABLED=true` with `APP_MODE=production`. See [`docs/integrations.md`](docs/integrations.md).

### OpenAI
Flow Assistant runs on a deterministic **mock provider** by default. The mock calls the same tools and needs no key.

Live AI uses the Responses API (structured JSON output, function tools, `store: false`, bounded tool loop) with `gpt-5.4-mini` and `text-embedding-3-small`. It is used only when all three hold:
- `OPENAI_API_KEY` is set;
- the organization is listed in `LIVE_AI_ORGANIZATION_IDS`;
- the organization is not a public demo sandbox.

Anonymous demo visitors always get the mock.

Spend controls:
- **Fail closed.** Models must be in the verified pricing registry (`MODEL_PRICING` in `lib/openai/client.ts`, with verification dates and official sources). Deprecated models such as `gpt-5-mini` (shutdown 2026-12-11) and unpriced models are refused before any request; there is no silent fallback.
- **Atomic reservation.** Every paid request (tool rounds, embeddings and retries included) reserves its worst-case cost, at the uncached input rate with reasoning tokens inside the output limit, before it is sent. The reservation is made against the deployment-wide daily cap `OPENAI_DAILY_SPEND_CAP_USD` (default $0.50), so concurrent requests cannot exceed the cap under the recorded prices.
- **Live evals** need `EVAL_LIVE_CONFIRM=yes` and are capped by `EVAL_MAX_USD` (default $1).

Knowledge chunks record their embedding space (provider, model, dimensions, version), so mock and OpenAI vectors are never compared. Switching provider re-indexes documents, and `pnpm kb:verify` checks retrieval quality.

None of this has been run against OpenAI yet. See [`docs/hosted-preview-v0.5.0.md`](docs/hosted-preview-v0.5.0.md) §1–§2 and §10.

## Testing
| Command | What it covers |
|---|---|
| `pnpm lint` / `pnpm typecheck` | ESLint (Next core-web-vitals + TS) and strict TypeScript |
| `pnpm test` | Unit + security tests (scoring, availability, messaging policy, AI safety, webhook signatures, crypto, SSRF, CSV, permissions, …) |
| `pnpm test:db` | SQL tests: RLS on all tables, cross-tenant read/write/link denial, roles, double-booking exclusion, append-only audit, dedup constraints |
| `pnpm test:integration` | DB-backed: concurrent booking, idempotency, atomic reschedule, WhatsApp→AI→booking journey, webhook dedup, handover lock, opt-out, queue claims/backoff/dead-letter/leases, tenant-scoped retrieval |
| `pnpm test:evals` | 63 deterministic AI evaluation cases (EN/AR FAQs, prices, booking, handover, medical, urgent, injection, cross-tenant, …) |
| `pnpm build && pnpm test:e2e` | Playwright against a production build: desktop + mobile journeys, **Arabic/RTL checks and an axe-core WCAG 2.1 A/AA scan of 22 routes in EN and AR**, nonce-CSP tests |
| `SMOKE_BASE_URL=… pnpm test:smoke` | Non-destructive smoke tests for a deployed preview (HTTP only, read-only unless `SMOKE_DEMO=1`) |
| `pnpm db:rehearse:hosted` | Supabase CLI migration push into a disposable local DB + SQL policy tests |
| `pnpm ai:spend-check --fake` / `pnpm kb:verify` | Spend-ledger check against reported usage (live mode needs a key and confirmation) / knowledge retrieval-quality check |

Latest recorded results: [`docs/testing.md`](docs/testing.md) and [`docs/final-audit.md`](docs/final-audit.md).

## Deployment
Vercel (app) + Supabase (Postgres/Auth) + separately hosted n8n. Runbook with guarded migrations, smoke tests and rollback: [`docs/deployment.md`](docs/deployment.md); plan, costs and authorization gates: [`docs/next-phase-hosted-preview.md`](docs/next-phase-hosted-preview.md); v0.5.0 step-by-step setup for Supabase Free, Vercel Hobby and a $5 OpenAI budget: [`docs/hosted-preview-v0.5.0.md`](docs/hosted-preview-v0.5.0.md). **Live preview (mock AI, synthetic data, messaging disabled):** https://clinicflow-ai-azure.vercel.app — Vercel Hobby `fra1` + Supabase Free, deployed from `main` @ `f42948f` on 2026-12-03. Remote smoke suite 12/12 and live QA 21/21 passed; evidence, screenshots and limitations: [`docs/hosted-preview-evidence.md`](docs/hosted-preview-evidence.md).

## Security approach
Defense in depth: server-side permission checks **and** RLS; validated memberships instead of client org IDs; verified and de-duplicated webhooks; HMAC + timestamp machine auth; deterministic AI safety; encrypted integration secrets; per-request **nonce-based CSP** (no inline scripts) and security headers; DB-backed rate limits; redacted logs; append-only audit log. Details: [`SECURITY.md`](SECURITY.md), [`docs/threat-model.md`](docs/threat-model.md).

## Privacy limitations
Synthetic data only; live messaging and real patient data are disabled by default; no DHA/DoH/MOHAP/HIPAA/GDPR compliance is claimed. Retention is configurable and enforced in the database by a daily purge job; backups, log drains and provider-side retention are outside it. See [`docs/privacy-and-compliance.md`](docs/privacy-and-compliance.md).

## Known issues & limitations
- External integrations (WhatsApp, OpenAI, email, Google Calendar, Instagram/Facebook, external CRM, Supabase Auth) are **implemented but not live-tested**; only mock/simulated paths are verified. On the hosted preview, demo sandbox creation and cleanup use the real Supabase Auth Admin API (verified); Supabase Auth email sign-up and password recovery are not live-tested.
- On a hosted Supabase database, Supabase Auth is required (the built-in password provider is disabled there).
- Realtime uses polling (4–30 s) locally; Supabase Realtime is prepared (publication) but not wired in the UI.
- CSP: scripts are nonce-only; `style-src` still allows `'unsafe-inline'` for inline style attributes (Radix/Recharts).
- The mock AI provider uses keyword intent detection; eval results do not represent live-model quality.
- Arabic: the whole UI is translated and RTL; data such as names, service names and seeded message bodies is shown as stored. The development-only `/dev/mailbox` and the fictional clinic website copy are English.
- n8n: 12/12 workflows imported into n8n 2.49.9, 11/11 trigger-based workflows executed via the CLI and WF01 executed end to end through its header-auth webhook — all against a local n8n process; the Docker Compose stack and a hosted n8n were not run here.
- Full list: [`docs/final-audit.md`](docs/final-audit.md) and [`docs/production-readiness.md`](docs/production-readiness.md).

## Roadmap
Supabase Realtime subscriptions in the inbox · Google Calendar OAuth connect flow · PDF knowledge ingestion with safe extraction · live-model eval runs · distributed rate limiting (Redis) · Vercel deployment with preview databases.

## Job description alignment
How each responsibility of an *AI Automation Specialist* role maps to routes, code, workflows, demo scenarios and tests: [`docs/job-alignment.md`](docs/job-alignment.md). Portfolio narrative: [`docs/portfolio-case-study.md`](docs/portfolio-case-study.md); demo script: [`docs/interview-demo.md`](docs/interview-demo.md).

## License
No license has been chosen yet; all rights reserved by the author until one is added.
