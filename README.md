<p align="center"><img src="public/brand/wordmark.svg" alt="ClinicFlow AI" width="280"></p>

<p align="center">
  <a href="https://clinicflow-ai-azure.vercel.app"><b>▶ Live demo</b></a> ·
  <a href="docs/portfolio-case-study.md">Case study</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/capabilities.md">Capabilities &amp; evidence</a> ·
  <a href="docs/hosted-preview-evidence.md">Deployment evidence</a>
</p>

<p align="center"><a href="https://github.com/Yasi19960923/Clinicflow-AI/actions/workflows/ci.yml"><img src="https://github.com/Yasi19960923/Clinicflow-AI/actions/workflows/ci.yml/badge.svg" alt="CI"></a></p>

<p align="center"><b>Connect. Automate. Convert.</b><br>A multi-tenant CRM, appointment booking, AI-assistant and workflow-automation platform for clinics in the UAE.</p>

> **Portfolio project. All data is synthetic.** "Nova Aesthetic Clinic" and every person, phone number, price and appointment in this repository and in the live demo are fictional. ClinicFlow AI is not affiliated with any real clinic. It must not be used with real patient data without an independent regulatory, privacy, security and clinical assessment.

![Dashboard (live hosted preview)](docs/screenshots/hosted/04-dashboard.png)

## Live demo

**https://clinicflow-ai-azure.vercel.app.** Click **Launch Interactive Demo** to get your own sandbox clinic workspace. Each sandbox is isolated from every other visitor, has the owner role, holds synthetic data and is deleted 4 hours after creation. No sign-up is needed.

| | Live preview (v0.5.0) |
|---|---|
| Hosting | Vercel Hobby, Frankfurt (`fra1`) · Supabase Free (PostgreSQL + pgvector + Auth) |
| AI assistant | **Deterministic mock provider.** The OpenAI integration is implemented but not enabled, and no API key is configured. |
| WhatsApp, email, social, calendar, external CRM | **Simulated.** Nothing is sent outside the platform; `LIVE_MESSAGING_ENABLED=false`. |
| Verification | Remote smoke suite 12/12 and live QA 21/21 on 2026-12-03, including sandbox expiry and cleanup. See [deployment evidence](docs/hosted-preview-evidence.md). |
| Cost | $0: free tiers only, no paid services |

**Suggested 3-minute tour** (all inside your sandbox):
1. **Demo center → WhatsApp simulator.** Ask "How much is a laser consultation?", then "I'd like to book a laser consultation at Downtown", then "1", then "YES". You get a confirmed booking with a reference.
2. Ask "Is laser safe if I'm pregnant?". The assistant gives a fixed safety reply and hands the conversation to staff; reply from the **Handover queue**.
3. **Leads** shows the lead's score breakdown and pipeline stage. **Analytics** shows the metrics with their definitions.
4. **Demo center:** fire 5 concurrent bookings for one slot (exactly 1 succeeds), and probe another tenant (0 rows; the database rejects the write).
5. Switch to **العربية** in the account menu to see the right-to-left (RTL) layout, or open the site on a phone.

| WhatsApp simulator booking | Human handover | Arabic (RTL) |
|---|---|---|
| ![WhatsApp simulator](docs/screenshots/hosted/07-whatsapp-simulator.png) | ![Handover](docs/screenshots/hosted/10-handover-reply.png) | ![Arabic RTL](docs/screenshots/hosted/13-dashboard-arabic-rtl.png) |
| **CRM pipeline** | **AI agent (mock provider)** | **Mobile** |
| ![Pipeline](docs/screenshots/hosted/05-crm-pipeline.png) | ![AI agent](docs/screenshots/hosted/19-ai-agent-mock.png) | ![Mobile](docs/screenshots/hosted/14-mobile-dashboard.png) |
| **Automations** | **Analytics** | **Tenant isolation** |
| ![Automations](docs/screenshots/hosted/11-automations.png) | ![Analytics](docs/screenshots/hosted/12-analytics.png) | ![Isolation](docs/screenshots/hosted/15-tenant-b-cannot-open-a-appointment.png) |

All screenshots above were taken from the live deployment. Local-build screenshots are in [`docs/screenshots/`](docs/screenshots).

## The problem
Aesthetic, dermatology and dental clinics get inquiries at all hours on WhatsApp, the website, Instagram and email. Reception answers the same administrative questions (prices, hours, locations) all day, follow-ups get missed, no-shows are handled by hand, and conversations are scattered across apps. Clinical questions still have to reach a qualified person quickly.

## What ClinicFlow AI does
- **Answers administrative questions** with *Flow Assistant*, grounded in the clinic's approved knowledge. A deterministic safety policy runs **before** any model call: clinical and urgent messages always go to a human, and a booking happens only after an explicit customer "YES" to a server-held proposal.
- **Captures and qualifies leads** into a CRM pipeline with an explainable engagement score.
- **Books appointments** with an availability engine (hours, breaks, buffers, notice and horizon). PostgreSQL prevents double booking with an exclusion constraint.
- **Automates follow-up:**
  - confirmations;
  - reminders 24 h and 2 h before;
  - follow-up sequences, no-show recovery and failure recovery.

  These run as idempotent, retryable jobs through a built-in executor, with 12 equivalent n8n workflows.
- **Centralizes conversations** in an omnichannel inbox with human takeover, internal notes, approved templates and AI drafts.
- **Reports** conversion, response times, AI resolution and automation health from database records.

## Demonstrated capabilities
Each entry carries the strongest evidence that exists for it. The full matrix with file and test references is in [`docs/capabilities.md`](docs/capabilities.md).

| Capability | Evidence |
|---|---|
| Per-visitor sandbox tenants (4 h TTL, quotas, automatic cleanup) | ✅ **Live**: created, expired and cleaned up on the hosted database |
| Multi-tenant isolation (RLS on 55/55 tables, composite tenant foreign keys) | ✅ **Live** probe and second-tenant check · ✅ SQL policy tests |
| CRM: leads, Kanban, scoring, notes, tags, import/export | ✅ **Live** · ✅ unit and E2E tests |
| AI booking flow with explicit confirmation and safety handover | ✅ **Live on the mock provider** · ✅ 63/63 deterministic evals |
| Booking engine and double-booking protection | ✅ **Live** (5 concurrent → 1 booked) · ✅ integration and SQL tests |
| Automations: outbox, job queue, retries, dead-letter | ✅ **Live** (reminder, failure → retry) · ✅ integration tests |
| Website chat widget, analytics, English/Arabic with RTL, mobile layout | ✅ **Live** · ✅ E2E tests incl. axe-core WCAG 2.1 A/AA scan |
| Security headers, nonce-based CSP, secure session cookies | ✅ **Live** · ✅ E2E tests |
| WhatsApp | 🟡 **Simulator live**: Meta-shaped payloads go through the real parser and pipeline · ⚪ Cloud API adapter implemented, not live-tested |
| OpenAI (Responses API, embeddings, spend ledger) | ⚪ Implemented and integration-tested with a fake provider · **not enabled or live-tested** |
| n8n workflows (12) | ✅ Imported and executed against the app with a local n8n 2.49.9 · not hosted |
| Email, Instagram/Facebook, Google Calendar, external CRM | 🟡 Mock or simulated · ⚪ adapters implemented, not live-tested |

✅ verified · 🟡 simulated · ⚪ implemented, not live-tested

## Architecture
A **modular monolith**: one Next.js application with domain modules in `features/*`, one PostgreSQL database that enforces tenancy with row-level security (RLS), and provider adapters behind interfaces with mocks.

```mermaid
flowchart LR
  subgraph Visitors
    U[Browser — staff UI / sandbox]
    W[Website chat widget]
  end
  subgraph Vercel["Vercel · fra1 · Next.js 16"]
    API[Route handlers<br/>Zod · permissions · rate limits · CSP]
    PIPE[Inbound pipeline]
    AI[Flow Assistant<br/>safety policy → tools → provider]
    SVC[CRM · booking · inbox services]
    OUT[Outbox + job queue<br/>built-in executor]
    SIM[Channel simulators<br/>WhatsApp · email · social]
  end
  DB[(Supabase PostgreSQL + pgvector<br/>RLS on every table)]
  AUTH[Supabase Auth<br/>Admin API]
  CRON[Vercel Cron · daily]
  MOCK[Mock AI provider]
  LLM[OpenAI — implemented,<br/>not enabled]:::off
  N8N[n8n — 12 workflows,<br/>local only]:::off
  U --> API
  W --> API
  SIM --> PIPE
  API --> PIPE --> AI --> SVC --> DB
  AI --> MOCK
  AI -.-> LLM
  SVC --> OUT --> DB
  API --> AUTH
  CRON -->|Bearer CRON_SECRET| API
  N8N -.->|HMAC-signed internal API| API
  classDef off stroke-dasharray: 4 4,color:#888
```

Key design decisions:
- **Security is enforced in the database.** Each user request runs as `authenticated` with the user's claims, as Supabase's PostgREST does. RLS therefore applies everywhere: locally, in CI and on Supabase.
- **Deterministic AI safety comes first, the model second.**
  - Medical, urgent and injection handling never depends on the model.
  - Model output cannot act directly: mutations go through pending actions held on the server.
- **Correctness by constraint.**
  - An exclusion constraint stops double booking.
  - Unique keys make webhooks, jobs and messages idempotent.
  - A transactional outbox makes side effects atomic with the business write that caused them.
- **Mocks run the real business logic** and are labelled "simulated", so the whole product can be demonstrated without paid APIs or live messaging.

More detail, including sequence diagrams, the data-access model and ADRs, is in [`docs/architecture.md`](docs/architecture.md) and [`docs/database.md`](docs/database.md).

## Technology
Next.js 16 (App Router, React 19, Turbopack) · TypeScript (strict) · Tailwind CSS v4 + Radix UI (shadcn-style) · Recharts · next-intl (English/Arabic, RTL) · PostgreSQL 16 + pgvector on Supabase · `postgres` driver · Zod 4 · OpenAI SDK (Responses API) · Vitest · Playwright · n8n 2.49.9 · GitHub Actions · Vercel.

## Quality
| Suite | Result |
|---|---|
| Unit and security (`pnpm test`) | 190/190 |
| SQL RLS and constraint tests (`pnpm test:db`) | 5/5 files |
| DB integration (`pnpm test:integration`): concurrency, journeys, queue semantics, isolation | 52/52 |
| Deterministic AI evals (`pnpm test:evals`), English and Arabic | 63/63 (mock provider) |
| Playwright E2E (desktop and mobile, English and Arabic, axe-core, CSP) | 72/72 |
| Remote smoke suite against production | 12/12 |
| Live QA against production | 21/21 |

CI runs lint, typecheck, unit, SQL, integration, evals, build, E2E, smoke, dependency audit and a secret scan on every push and pull request. The latest recorded results are in [`docs/testing.md`](docs/testing.md) and [`docs/final-audit.md`](docs/final-audit.md).

## Security and privacy
- **Access control:**
  - Permissions are checked on the server **and** enforced by RLS.
  - The active organization comes from a validated membership, never from the client.
- **Inbound traffic:**
  - Webhooks are HMAC-verified and de-duplicated.
  - Machine endpoints use HMAC with a timestamp.
  - Rate limits are stored in the database.
- **Data and secrets:**
  - Integration secrets are encrypted with AES-GCM.
  - Logs are redacted.
  - The audit log is append-only.
- **Browser:** per-request nonce-based CSP and security headers.

No DHA/DoH/MOHAP/HIPAA/GDPR compliance is claimed. Details: [`SECURITY.md`](SECURITY.md), [`docs/threat-model.md`](docs/threat-model.md), [`docs/privacy-and-compliance.md`](docs/privacy-and-compliance.md).

## Known limitations
- **External integrations are not live.**
  - WhatsApp, email, Instagram/Facebook, Google Calendar and external CRM are mock or simulated on the preview. Their live adapters are implemented but not live-tested.
  - The Google Calendar OAuth connect flow and the HubSpot/Zoho connectors are not implemented.
- **AI runs on the mock provider.** It uses keyword intent detection, so the evals do not measure live-model quality. The OpenAI path, including the spend ledger, has not been run against OpenAI.
- **Supabase Auth:** sandbox provisioning and cleanup through the Admin API are verified live. Email sign-up and password recovery are not live-tested.
- **Preview hosting:**
  - Free tiers: Supabase pauses after about a week of inactivity, and Vercel Hobby is for non-commercial use.
  - The scheduler cron runs at most daily.
  - Functions run on Node.js 26.x because of the `engines` range.
  - The `vector`, `btree_gist` and `pg_trgm` extensions live in the `public` schema.
- **n8n:** verified against a local n8n process only; it is not hosted.
- **Realtime:** the UI polls every 4–30 s; Supabase Realtime is prepared but not wired in.
- **CSP:** `style-src` still allows `'unsafe-inline'` for inline style attributes (Radix/Recharts).
- **Arabic:** stored data such as names and seeded message bodies is shown as stored; the fictional clinic website copy is English.

Full list: [`docs/hosted-preview-evidence.md`](docs/hosted-preview-evidence.md) §8, [`docs/production-readiness.md`](docs/production-readiness.md), [`docs/final-audit.md`](docs/final-audit.md).

## Run it locally
Prerequisites: Node 22+, pnpm 10, and PostgreSQL 16 with `pgvector` (the `postgresql-16-pgvector` package, or the `pgvector/pgvector:0.8.0-pg16` image).

```bash
pnpm install --frozen-lockfile
```
```bash
cp .env.example .env.local   # defaults run fully in demo mode
```
```bash
pnpm db:reset                # local DB only: shim + migrations + synthetic seed
```
```bash
pnpm dev                     # http://localhost:3000
```

Then click **Launch Interactive Demo**, or sign in locally as one of the seeded users (`owner@nova-demo.example`, `reception@…`, `clinician@…` and others; the password is `SEED_USER_PASSWORD` from `.env.example`). The seed creates two fictional tenants:
- **Nova Aesthetic Clinic:** 3 branches, 8 staff, 100 leads, 40 conversations, 60 appointments and 12 workflows.
- **Crescent Dental Studio:** a small second tenant used for isolation tests.

| Task | Command |
|---|---|
| Lint / typecheck / unit | `pnpm lint` · `pnpm typecheck` · `pnpm test` |
| SQL policy / integration / evals | `pnpm test:db` · `pnpm test:integration` · `pnpm test:evals` |
| Build + E2E | `pnpm build && pnpm test:e2e` |
| Smoke tests against a deployment | `SMOKE_BASE_URL=https://… SMOKE_DEMO=1 pnpm test:smoke` |
| Automation jobs | `pnpm worker:run` · `pnpm worker:run --loop` |

Further setup:
- **Hosted deployment:** [`docs/deployment.md`](docs/deployment.md) and [`docs/hosted-preview-v0.5.0.md`](docs/hosted-preview-v0.5.0.md) cover guarded migrations through the Supabase CLI, environment variables and rollback. Local DB tooling refuses hosted Supabase URLs.
- **WhatsApp:** going-live checklist in [`docs/integrations.md`](docs/integrations.md).
- **n8n:** [`n8n/README.md`](n8n/README.md).
- **OpenAI:** live AI needs an API key **and** an allowlisted, non-demo organization. Public sandboxes always use the mock. Every paid request reserves its worst-case cost against a daily cap before it is sent. See [`docs/hosted-preview-v0.5.0.md`](docs/hosted-preview-v0.5.0.md) §1–§2 and §10.

## Repository structure
```
app/            routes only: (marketing) (auth) (dashboard) widget/ api/
features/       business logic per domain: leads, appointments, conversations, ai-agent, knowledge-base, automations, analytics, demo…
integrations/   provider adapters (whatsapp, email, social, calendar, crm), each with a mock
lib/            db contexts (RLS), auth, api wrapper, security, permissions, env, i18n, queue
supabase/       forward-only migrations, SQL policy tests, local-only auth shim
n8n/            12 generated, importable workflows
tests/          unit, security, integration, e2e, smoke, ai-evals
docs/           architecture, case study, capabilities, deployment, testing, security, privacy
```

## Documentation
| Document | Contents |
|---|---|
| [Case study](docs/portfolio-case-study.md) | problem, decisions, challenges, outcome |
| [Architecture](docs/architecture.md) | layers, data access, sequences, deployment topology, ADRs |
| [Capabilities](docs/capabilities.md) | what is demonstrated and the evidence for each item |
| [Deployment evidence](docs/hosted-preview-evidence.md) | live deployment, QA results, screenshots, limitations, rollback |
| [Demo guide](docs/demo-guide.md) · [Interview demo](docs/interview-demo.md) | scenarios A–H and a timed walkthrough |
| [Testing](docs/testing.md) · [Final audit](docs/final-audit.md) | recorded results |
| [Job alignment](docs/job-alignment.md) | mapping to an *AI Automation Specialist* role |

## Roadmap
Supabase Realtime in the inbox · a Google Calendar OAuth connect flow · a capped live-model evaluation run · PDF knowledge ingestion · distributed rate limiting · preview databases for preview deployments.

## License
No license has been chosen yet; all rights are reserved by the author until one is added.
