# Architecture

ClinicFlow AI is a **modular monolith**: one Next.js application with clear internal layers, one PostgreSQL database, and an optional, separately hosted n8n instance. Microservices were deliberately avoided — the domain boundaries live in `features/*` and can be extracted later if load requires it.

## Layers

| Layer | Location | Responsibility |
|---|---|---|
| Presentation | `app/(marketing)`, `app/(auth)`, `app/(dashboard)`, `app/widget`, `components/*` | Server Components fetch data under RLS; small client components handle interaction. Tailwind v4 tokens, Radix primitives, Recharts, next-intl (EN/AR + RTL). |
| Application / API | `app/api/**/route.ts`, `lib/api/handler.ts` | `authed()` wrapper: correlation ID, CSRF same-origin check, `requireAuth(permission)`, DB-backed rate limit, Zod validation, sanitized errors. `publicHandler()` for webhooks/widget/machine endpoints with their own authentication. |
| Domain services | `features/*` | CRM (`leads`, `contacts`), booking (`appointments`), conversations (pipeline, messaging, policy, widget), AI agent, knowledge base, automations (outbox, jobs, worker, handlers), analytics, demo, audit. |
| Integrations | `integrations/*` | Provider interfaces + live adapters + mocks: WhatsApp Cloud API, email (mock/Resend), social (simulated), calendar (mock/Google contract), CRM (mock/REST). |
| Data | `supabase/migrations`, `lib/db` | PostgreSQL 16 + pgvector, RLS everywhere, exclusion constraint for bookings, transactional outbox, durable jobs. |
| Automation | `features/automations`, `n8n/workflows` | Built-in executor + n8n executor via signed internal APIs; one authoritative executor per workflow. |

## Database access model

```mermaid
flowchart TB
  R[Request] --> H{Route handler}
  H -->|authed / requirePage| AC["getAuthContext<br/>session → memberships → active org"]
  AC --> WU["withUser(userId)<br/>SET LOCAL ROLE authenticated<br/>request.jwt.claims = sub"]
  WU --> RLS[("RLS policies<br/>app.has_role(org, roles)")]
  H -->|verified webhook / worker / demo provisioning| WS[withService<br/>role service_role, explicit org scoping]
  WU -.->|outbox/jobs side effects only| AS["asSystem(tx)<br/>same transaction"]
```

* **`withUser`** reproduces exactly what Supabase PostgREST does: it switches to the `authenticated` role and sets the JWT claims for the transaction, so every query is filtered by RLS. This works identically on hosted Supabase (pooler connection) and on the local PostgreSQL shim.
* **`withService`** bypasses RLS and is restricted to signature-verified webhooks, background jobs, demo provisioning and authentication bootstrap. Every statement in those paths is scoped by an organization ID that was independently resolved (e.g. WhatsApp `phone_number_id` → `integration_connections`).
* **`asSystem`** temporarily elevates *inside an already-authorized user transaction* to write system tables users cannot write directly (`outbox_events`, `jobs`). The business row was already accepted by RLS in the same transaction, so the event/job is atomic with it.

## Inbound message → AI → booking (sequence)

```mermaid
sequenceDiagram
  autonumber
  participant C as Customer (WhatsApp)
  participant M as Meta Cloud API
  participant W as /api/webhooks/whatsapp
  participant P as Pipeline
  participant S as Safety policy
  participant A as Flow Assistant (provider + tools)
  participant DB as PostgreSQL
  participant Q as Outbox / Jobs
  C->>M: "Book a laser consultation at Downtown"
  M->>W: POST (X-Hub-Signature-256)
  W->>W: verify HMAC over raw body (timing-safe)
  W->>DB: insert webhook_events (dedup key = wamid)
  W->>P: processInboundMessage
  P->>DB: contact upsert, message insert (dedup), lead create/update, scoring
  P->>DB: lock conversation (owner_type)
  alt human owns conversation
    P-->>W: no AI reply (notify staff)
  else AI owns
    P->>S: assessSafety(text)
    S-->>P: NONE
    P->>A: runAgentTurn
    A->>DB: tools: list_services, get_service_details, get_available_slots
    A->>DB: store pending OFFER (server-held)
    A-->>P: reply with numbered slots
  end
  C->>W: "1" then "YES"
  P->>A: pending OFFER → create_booking_request → pending BOOK
  P->>DB: explicit YES → bookAppointment (transaction + exclusion constraint)
  DB->>Q: outbox appointment.confirmed → jobs (confirmation, reminders 24h/2h)
  P-->>C: "Your appointment … is confirmed. Reference A-000123"
```

## Clinical question → human handover

```mermaid
sequenceDiagram
  participant C as Customer
  participant P as Pipeline
  participant S as Safety policy
  participant DB as PostgreSQL
  participant J as handover_notify job (WF08)
  participant Staff as Clinician / Reception
  C->>P: "Is laser safe if I'm pregnant?"
  P->>S: assessSafety → CLINICAL
  S-->>P: fixed safe reply + handover CLINICAL_QUESTION
  P->>DB: human_handovers (one active per conversation), conversation.owner_type = HUMAN
  P->>DB: outbox conversation.handover_requested → job
  P-->>C: fixed reply (no medical advice)
  J->>DB: assign least-loaded clinician, notification
  C->>P: follow-up message
  P-->>P: owner_type = HUMAN → AI stays silent
  Staff->>P: reply from inbox (sendOutbound, AGENT)
  Staff->>DB: resolve handover (optionally reactivate AI)
```

## Automation: outbox, jobs, executors

```mermaid
flowchart LR
  TX[Business transaction] -->|emitEvent| OB[(outbox_events<br/>unique idempotency_key)]
  OB -->|same transaction| JB[(jobs<br/>unique dedup_key, run_at, executor)]
  SCH[Scheduler tick<br/>cron / n8n / pnpm worker:run / Run due jobs] --> JB
  JB -->|claim FOR UPDATE SKIP LOCKED + lease| BI[Built-in executor]
  JB -->|/api/internal/jobs/claim| N8N[n8n workflow]
  N8N -->|/api/internal/jobs/execute| H[ClinicFlow handlers]
  BI --> H
  H -->|success| OK[SUCCEEDED + automation_executions]
  H -->|retryable error| RB[FAILED, run_at = now + backoff·jitter]
  RB -->|attempts ≥ max| DLQ[DEAD_LETTER + notification]
  DLQ -->|authorized manual retry| JB
```

* Delivery is **at-least-once**. Handlers are idempotent via deterministic message idempotency keys (`confirmation:<appt>:v<version>`, `reminder-msg:<appt>:v<version>:<h>h`, …) and unique constraints.
* Each workflow has exactly **one authoritative executor** (`automation_workflows.executor`): `BUILT_IN` (default) or `N8N`. Jobs are stamped with the executor at enqueue time; switching a workflow's executor moves its `PENDING`/`FAILED` jobs. n8n plays four distinct roles, and only one of them executes jobs (`features/automations/executor-policy.ts`):
  * **Built-in authoritative executor**: ClinicFlow's worker claims and runs the jobs (all workflows; default).
  * **n8n authoritative job executor**: n8n claims jobs via `/api/internal/jobs/claim` and runs them via `/api/internal/jobs/execute` (WF02, WF03, WF05, WF07, WF08, WF11, WF12). Only these may be set to `N8N`.
  * **n8n scheduler trigger**: n8n only POSTs `/api/internal/scheduler` (WF04, WF06, WF09, WF10; `system_retention` is internal). Built-in only.
  * **n8n inbound webhook orchestration**: n8n forwards verified inbound messages to `/api/internal/messages`, which runs the built-in pipeline (WF01). Built-in only.
* `N8N` for a built-in-only workflow would never be claimed. It is rejected by `PATCH /api/automations/[id]` (422 `VALIDATION_FAILED`, checked before any write), by the database trigger `app.enforce_workflow_executor()` (covers the Supabase Data API and every other path; rejects only a transition *into* `N8N`, so legacy rows can still be switched back) and in the UI (option disabled). `enqueueJob` always stamps their jobs `BUILT_IN`, and a manual retry (`retryJob`) re-stamps them `BUILT_IN`. Remediation for legacy rows: `n8n/README.md`.
* Abandoned leases (`PROCESSING` with expired `lease_expires_at`) are reclaimed automatically.

## AI agent

`features/ai-agent/agent.ts` (orchestrator) — order of precedence per turn:
1. AI enabled? Daily/org budget, demo quota (playground and drafts count in sandboxes) and the deployment-wide spend cap not reached? Otherwise → staff handover.
2. **Deterministic safety** (`policy.ts`, EN+AR): urgent → fixed emergency guidance (998) + urgent handover; clinical/medication/suitability → fixed reply + clinician handover; prompt injection / other-customer data / sensitive IDs → refusal; opt-out; complaints and human requests → handover.
3. **Server-held pending actions**: numeric slot selection, contact capture, and *explicit* YES/NO (`isAffirmative`) before any booking, reschedule or cancellation executes.
4. **Provider** using **scoped tools** (`tools.ts`) bound to the conversation's organization and contact:
   - `providers/openai.ts`: Responses API with strict JSON schema + function tools, `store:false`, ≤4 rounds, one tool call per round, ≤6 tool calls per turn, tool results ≤8 KB;
   - or `providers/mock.ts`.

   Each paid round (and each paid embedding) first reserves its worst-case cost in the deployment-wide spend ledger (`spend.ts`; see docs/deployment.md, "AI spend controls"). A refusal hands the turn to staff with `BUDGET_EXCEEDED`.
5. **Post-validation**: Zod schema, false-booking-claim guard, safety category enforcement.
6. Recording: `ai_interactions` (tool names + status only), `ai_usage_events` (tokens, estimated cost with stored pricing assumption).

The safety prompt is code-owned and versioned (`BASE_PROMPT_VERSION`). Organization "custom instructions" are fenced and appended after the policy; they cannot add tools or permissions.

### RAG pipeline
Publish (manager) → `knowledge.published` → `knowledge_index` job → normalize → chunk (~700 chars, overlap) → embed (OpenAI `text-embedding-3-small` @1536 dims, or deterministic hashed mock) → replace chunks for the current version, deactivate older ones. Embedding runs unlocked; the write runs under the document's row lock and re-reads the document, so concurrent jobs, retries and edits made during embedding can never leave a partial, mixed-version or stale index (`tests/integration/knowledge-index-concurrency.test.ts`). Each chunk records its embedding space (provider, model, dimensions, version); the provider follows the organization's live-AI decision (`features/ai-agent/live-access.ts`), and the scheduler re-indexes documents that have no chunks in the current space. Retrieval: pgvector cosine (HNSW index) filtered to the org, `PUBLISHED`, non-expired, current version, same embedding space; keyword (`tsvector`) OR-prefix fallback. Drafts and other tenants are never retrieved (integration-tested).

## Website widget
`/widget/[org]` (iframe, `frame-ancestors` from `WIDGET_ALLOWED_ORIGINS`) and `public/widget.js` (embed script). Anonymous visitors get a scoped session token (`widget_sessions`, hashed, 2 h TTL, 60-message cap, origin allowlist, per-session and per-IP rate limits). The token can only reach its own contact and conversation; internal notes are never returned.

## Realtime
Supabase Realtime is prepared (`supabase_realtime` publication on messages/conversations/notifications/handovers, RLS-filtered). The current UI uses authenticated polling (thread 4 s, list 20 s, notifications 30 s), which works on any PostgreSQL. Wiring Supabase Realtime channels is on the roadmap.

## Deployment topology

### As deployed: hosted preview v0.5.0 (2026-12-03)
```mermaid
flowchart LR
  U[Visitors<br/>per-visitor sandbox tenants] -->|HTTPS · nonce CSP · HSTS| V[Vercel Hobby · fra1<br/>Next.js 16 functions]
  C[Vercel Cron · daily 03:17 UTC] -->|Bearer CRON_SECRET| V
  V -->|pooler · withUser RLS / withService| S[(Supabase Free<br/>PostgreSQL + pgvector<br/>RLS forced on 55/55 tables)]
  V -->|Auth Admin API<br/>sandbox users only| A[Supabase Auth]
  V --> MK[Mock AI provider<br/>+ mock embeddings]
  V --> SIM[Simulated channels<br/>WhatsApp · email · social · calendar · CRM]
  O[OpenAI API]:::off -.-|implemented, no key configured| V
  N[n8n]:::off -.-|12 workflows, verified locally only| V
  M[Meta webhooks]:::off -.-|adapter implemented, not live-tested| V
  classDef off stroke-dasharray: 4 4,color:#888
```

| Element | As deployed |
|---|---|
| App | Vercel Hobby, functions in `fra1`, production domain `clinicflow-ai-azure.vercel.app`, Node.js 26.x runtime (see the limitations in [`hosted-preview-evidence.md`](hosted-preview-evidence.md) §8) |
| Database and auth | Supabase Free; 10 forward-only migrations; the app reaches it through the connection pooler with `prepare: false` |
| Mode switches | `APP_MODE=demo`, `DEMO_MODE=true`, `LIVE_MESSAGING_ENABLED=false`, `REAL_PATIENT_DATA_ENABLED=false`, `EMAIL_PROVIDER=mock`; no `OPENAI_API_KEY` |
| Scheduling | Built-in executor. It runs on demand from the Automations and Demo center pages, on every new sandbox (expired-sandbox cleanup) and from the daily Vercel Cron tick. |
| Not deployed | n8n, live OpenAI, Meta/WhatsApp, email provider, Google Calendar, external CRM |

### Target production topology (not deployed)
```mermaid
flowchart LR
  U[Users / visitors] --> V[Vercel — Next.js app]
  M[Meta webhooks] --> V
  V --> S[(Supabase Postgres + Auth<br/>RLS, pgvector)]
  V --> O[OpenAI API]
  N["n8n (Docker / managed)<br/>separately hosted"] -->|signed internal APIs| V
  C[Scheduler<br/>n8n or external cron] -->|Bearer CRON_SECRET| V
```
n8n must not run inside Vercel serverless functions. How often Vercel Cron can run depends on the plan (at most daily on Hobby). n8n, or another external scheduler, is the recommended minute-level trigger. **Run due jobs now** is a disclosed manual fallback in demos.

## Architecture decisions (ADR summary)
| # | Decision | Rationale |
|---|---|---|
| 1 | Modular monolith on Next.js | One deployable, shared types, simplest operations for a single team. |
| 2 | `postgres` driver + `SET LOCAL ROLE authenticated` instead of supabase-js data access | Same RLS semantics as PostgREST, transactions across tables (booking + outbox), works on plain PostgreSQL for tests/CI. |
| 3 | Local auth provider + optional Supabase Auth | Fully runnable offline demo; Supabase Auth wired through `@supabase/ssr` for hosted use. |
| 4 | CHECK constraints instead of Postgres enums | Easier forward-only evolution of status vocabularies. |
| 5 | Exclusion constraint on `(provider_id, tstzrange(starts_at, blocked_until))` for active statuses | Double-booking prevented by the database even under concurrency; buffers included. |
| 6 | Transactional outbox + DB job queue (no external broker) | Atomic events, at-least-once delivery, simple ops; n8n optional. |
| 7 | Deterministic safety before LLM | Medical safety must not depend on a model's judgment. |
| 8 | Mock providers that run real business logic | Demo and CI without paid APIs; honest "simulated" labels. |
| 9 | Polling fallback for realtime | Works everywhere; Supabase Realtime is an incremental upgrade. |
| 10 | Integer fils for money, `timestamptz` + Asia/Dubai display | Avoid float errors; correct UAE time display (no DST). |
