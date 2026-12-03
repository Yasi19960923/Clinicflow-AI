# n8n workflows for ClinicFlow AI

Twelve importable workflows live in `workflows/`. They are **generated** by `scripts/generate-n8n-workflows.mjs` — edit the generator, then run `node scripts/generate-n8n-workflows.mjs`.

n8n is operated **separately** from the ClinicFlow app (Docker or managed n8n). It must not run inside Vercel serverless functions. Without n8n, ClinicFlow's built-in executor runs every workflow.

## Design
ClinicFlow owns business rules and messaging policy (consent, opt-out, WhatsApp 24-hour window, template approval, AI ownership lock, idempotency). n8n owns orchestration: scheduling, claiming jobs, retries at the HTTP level, and optional integration side-steps (e.g. paging staff).

| Pattern | Workflows | Flow |
|---|---|---|
| Scheduler | 04 Reminder, 06 Follow-up, 09 Daily summary, 10 Failure recovery | Schedule → `POST /api/internal/scheduler` (Bearer `CRON_SECRET`) → IF dead-letters → escalate |
| Event-driven executor | 02, 03, 05, 07, 08, 11, 12 | Schedule (every minute) → Code: HMAC-sign → `POST /api/internal/jobs/claim` → Split Out → Code: sign → `POST /api/internal/jobs/execute` |
| Ingestion | 01 Incoming message | Webhook (header auth) → validate → sign → `POST /api/internal/messages` → respond |

One authoritative executor per workflow: set a workflow's executor to **n8n** in ClinicFlow → Automations before activating its event-driven n8n workflow; otherwise the built-in executor processes those jobs and n8n claims nothing. Scheduler workflows only trigger ClinicFlow's scheduler and are safe to run alongside the built-in executor (idempotent dedup keys per time bucket). Their workflows (`wf04_appointment_reminder`, `wf06_lead_follow_up`, `wf09_daily_operations_summary`, `wf10_integration_failure_recovery`, plus the internal `system_retention`) are **built-in executor only**: their n8n workflows never claim jobs, so ClinicFlow rejects switching them to n8n (`PATCH /api/automations/[id]` returns `VALIDATION_FAILED`) and the Automations UI disables the n8n option for them.

Every scheduled and executor workflow also has a **Run now (manual test)** trigger.

## Setup
```bash
openssl rand -hex 32   # use for N8N_ENCRYPTION_KEY, INTERNAL_API_SECRET, CRON_SECRET
```
```bash
docker compose up -d
```
```bash
docker compose exec n8n n8n import:workflow --separate --input=/workflows
```
Environment (see `docker-compose.yml`): `CLINICFLOW_BASE_URL`, `CLINICFLOW_INTERNAL_API_SECRET` (= app `INTERNAL_API_SECRET`), `CLINICFLOW_CRON_SECRET` (= app `CRON_SECRET`), `NODE_FUNCTION_ALLOW_BUILTIN=crypto`, `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, `N8N_ENCRYPTION_KEY`. WF01's webhook needs an n8n **Header Auth** credential (create it in n8n; never commit it). `scripts/n8n-local-verify.mjs` documents the full local procedure (env, credential import, publish, assertions); run it against a throwaway `N8N_USER_FOLDER`. No credentials or customer payloads are stored in the JSON files.

Signed request format (see `lib/security/machine-auth.ts`): `x-clinicflow-timestamp: <unix seconds>` and `x-clinicflow-signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`, accepted within ±5 minutes.

## Schedule profiles (v0.4.0)
Every trigger is one n8n execution, so schedules drive n8n Cloud cost. `scripts/n8n-schedule.mjs` defines three profiles; the committed JSON uses `standard`. Triggers below show the `standard` cadence.

| Profile | Intended for | Scheduler workflows 04/06/09/10 | Event executors (only if switched to the n8n executor) |
|---|---|---|---|
| `standard` | self-hosted n8n (unlimited) | every 5 min / hourly / daily / every 10 min → **14,167**/month | every minute → 312,480/month |
| `preview` | n8n Cloud Pro (~10k) | 15 min / hourly / daily / 30 min → **5,239**/month | every 15 min → 20,832/month |
| `minimal` | n8n Cloud Starter (~2.5k) | 30 min / 4 h / daily / hourly → **2,449**/month | every 30 min → 10,416/month |

```bash
node scripts/generate-n8n-workflows.mjs --profile=preview --report --max-executions=10000
```
Writes to the gitignored `n8n/dist/preview/` and fails if the scheduler workflows exceed the quota. Per-workflow overrides: `N8N_SCHEDULE_OVERRIDES='{"wf04_appointment_reminder":"*/10 * * * *"}'` (validated: known keys, daily-repeating 5-field crons). Figures assume a 31-day month.

## Per-workflow reference
| # | Workflow | Trigger | Credentials / env | Example input | Example output | Retry | Failure behaviour |
|---|---|---|---|---|---|---|---|
| 01 | Incoming WhatsApp Message | Header-auth webhook with a normalized, already-verified event | Header Auth credential, INTERNAL secret | `examples/normalized-message-event.json` | `{received, conversationId, aiOutcome}` | HTTP node 3 tries | Invalid event → error execution; ClinicFlow dedups by `externalId` |
| 02 | Website Lead Capture | Polls (every minute in `standard`), claims `website_lead_capture` | INTERNAL secret | `examples/claim-response.json` | `{data:{outcome}}` | 3 tries + job backoff | Failed jobs retried by ClinicFlow backoff, dead-letter after max attempts |
| 03 | Booking Confirmation | claims `appointment_confirmation`, `calendar_sync` | INTERNAL secret | claim response | outcome | same | same |
| 04 | Appointment Reminder | every 5 min → scheduler | CRON secret | – | scheduler summary | 3 tries | IF dead-letters → escalate branch |
| 05 | Rescheduling | claims `appointment_rescheduled`, `appointment_cancelled` | INTERNAL | claim response | outcome | same | same |
| 06 | Lead Follow-Up | hourly → scheduler | CRON | – | summary | 3 tries | escalate branch |
| 07 | No-Show Recovery | claims `no_show_recovery` | INTERNAL | claim response | outcome | same | same |
| 08 | AI Human Handover | claims `handover_notify` | INTERNAL | claim response | outcome | same | same |
| 09 | Daily Operations Summary | daily 03:00 UTC (07:00 Dubai) → scheduler | CRON | – | summary | 3 tries | escalate branch |
| 10 | Integration Failure Recovery | every 10 min → scheduler | CRON | – | summary | 3 tries | escalate branch |
| 11 | Contact Opt-Out | claims `opt_out_cleanup` | INTERNAL | claim response | outcome | same | same |
| 12 | Knowledge Base Sync | claims `knowledge_index` | INTERNAL | claim response | outcome | same | same |

## Verification status (recorded 2026-12-02, WF01 on 2026-12-03, this repository)
| Check | Result |
|---|---|
| Structural validation (`N8N_NODES_BASE=… node scripts/validate-n8n-workflows.mjs`): node types and typeVersions exist in n8n-nodes-base 2.49.9, connections resolve, no embedded credentials/secrets | **12/12 PASS** |
| `n8n import:workflow --separate` into n8n **2.49.9** (sqlite) | **12/12 imported** |
| `n8n execute` of workflows 02–12 against a running ClinicFlow production build (signed scheduler/claim/execute calls) | **11/11 status `success`** |
| End-to-end executor proof: a real `knowledge_index` job with executor `N8N` was claimed by WF12, executed by ClinicFlow and completed | job `SUCCEEDED`, execution recorded with executor `N8N` |
| WF01 end to end — `node scripts/n8n-local-verify.mjs`: per-run demo Header Auth credential (generated at runtime, never committed), temporary WF01 copy imported and published, `n8n start`, real HTTP calls to `/webhook/clinicflow-incoming-message` against a running ClinicFlow build | **8/8 PASS**: wrong header → 403 and missing header → 403 (no message created); authorized event → `{"received":true,"aiOutcome":"REPLIED"}`; inbound message persisted; AI reply recorded (simulated delivery); replayed external id de-duplicated |
| Docker Compose stack | **Not run here** (no Docker daemon in the build environment) |

Note: the npm package `n8n@2.49.9` requires **Node.js ≥ 24** when run outside Docker (verification used Node 24.23.0 with `isolated-vm` rebuilt). The official Docker image bundles its own Node runtime.

## Licensing
n8n is distributed under the **Sustainable Use License** (fair-code). Running it internally for your own business is permitted; embedding, white-labelling or offering n8n as part of a commercial SaaS requires reviewing n8n's license terms (and possibly an enterprise/embed agreement). ClinicFlow does not embed the n8n editor.
