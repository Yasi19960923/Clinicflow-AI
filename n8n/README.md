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

### One authoritative executor per workflow
Each ClinicFlow workflow has exactly one **authoritative executor**: the component that claims and runs its jobs. The n8n workflows play four different roles, and only one of them can be an executor:

| Role | What it does | Workflows | Executor setting in ClinicFlow |
|---|---|---|---|
| **Built-in authoritative executor** | ClinicFlow's own worker claims and runs the jobs (default) | all 12 | `Built-in` |
| **n8n authoritative job executor** | n8n claims the jobs (`/api/internal/jobs/claim`) and runs them through ClinicFlow (`/api/internal/jobs/execute`) | 02, 03, 05, 07, 08, 11, 12 | `n8n` allowed: switch to it **before** activating the n8n workflow, otherwise the built-in executor processes the jobs and n8n claims nothing |
| **n8n scheduler trigger** | n8n is only a clock: it POSTs `/api/internal/scheduler`; the jobs are claimed by the built-in executor | 04, 06, 09, 10 (and the internal `system_retention` job) | `Built-in` only |
| **n8n inbound webhook orchestration** | n8n receives an inbound webhook and forwards the verified message to `/api/internal/messages`; ClinicFlow processes it on its built-in pipeline | 01 | `Built-in` only |

Scheduler triggers are safe to run alongside the built-in executor (idempotent dedup keys per time bucket). Because the scheduler-trigger and inbound-webhook workflows never claim jobs, an `n8n` executor for them would leave their jobs `PENDING` forever. The policy is enforced in three places (`features/automations/executor-policy.ts`):
- `PATCH /api/automations/[id]` rejects `executor: "N8N"` for them with `422 VALIDATION_FAILED` and a workflow-specific message, before anything is written;
- the database trigger `app.enforce_workflow_executor()` rejects assigning `N8N` to them through any other path (for example the Supabase Data API);
- the Automations UI disables the n8n option for them and explains why in English and Arabic.

New jobs of these workflows are always stamped `BUILT_IN`, even if a workflow row was misconfigured before the policy existed.

### Remediating a workflow already set to n8n
A workflow row set to `N8N` before this policy existed stays editable and can be switched back. Run the remediation per organization, and only with the operator's authorization on a hosted database.
1. **Detect** (read-only):
   ```sql
   select w.organization_id, w.key,
          count(j.*) filter (where j.status in ('PENDING','FAILED'))                              as movable_jobs,
          count(j.*) filter (where j.status = 'PROCESSING' and j.lease_expires_at < now())        as expired_leases,
          count(j.*) filter (where j.status = 'PROCESSING' and j.lease_expires_at >= now())       as active_leases
   from automation_workflows w
   left join jobs j on j.organization_id = w.organization_id and j.workflow_key = w.key and j.executor = 'N8N'
   where w.executor = 'N8N'
     and w.key in ('wf01_incoming_whatsapp','wf04_appointment_reminder','wf06_lead_follow_up',
                   'wf09_daily_operations_summary','wf10_integration_failure_recovery')
   group by 1, 2;
   ```
   Also list every stranded job, including `system_retention` (which has no workflow row):
   ```sql
   select organization_id, workflow_key, status, count(*) from jobs
   where executor = 'N8N' and status in ('PENDING','FAILED','PROCESSING','DEAD_LETTER')
     and workflow_key in ('wf01_incoming_whatsapp','wf04_appointment_reminder','wf06_lead_follow_up',
                          'wf09_daily_operations_summary','wf10_integration_failure_recovery','system_retention')
   group by 1, 2, 3;
   ```
2. **Switch back** in ClinicFlow → Automations (OWNER/ADMIN): set the executor to **Built-in**. This is the supported path: it is audited (`automation.workflow_updated`) and moves the workflow's `PENDING`/`FAILED` jobs to `BUILT_IN` in the same transaction. Job ids, `dedup_key`, `run_at`, `attempts` and payloads are preserved, so message idempotency keys are unchanged and nothing is sent twice. Execution history (`automation_executions`) is not touched. `SUCCEEDED`, `CANCELLED` and `DEAD_LETTER` jobs are not moved. A dead letter can be retried from the jobs panel at any time, before or after the switch: a manual retry re-stamps a job of a built-in-only workflow `BUILT_IN` (`retryJob` in `features/automations/jobs.ts`), so it is not retried into an unclaimed `N8N` job.
3. **Expired leases** (only possible if a custom n8n workflow claimed these jobs without a `jobTypes` filter): after the lease has expired, move them in one service-role transaction scoped to the organization, and the built-in executor reclaims them like any abandoned lease:
   ```sql
   update jobs set executor = 'BUILT_IN'
   where organization_id = '<org id>' and executor = 'N8N' and status = 'PROCESSING' and lease_expires_at < now()
     and workflow_key in ('wf01_incoming_whatsapp','wf04_appointment_reminder','wf06_lead_follow_up',
                          'wf09_daily_operations_summary','wf10_integration_failure_recovery','system_retention');
   ```
   Do not touch jobs with an active lease; wait for them to finish or expire.
4. **Verify**: re-run the detection query (no rows), then run due jobs (Automations → *Run due jobs now*, or `pnpm worker:run`).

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
| **All 12 workflows, real triggers (2026-12-04)**: `node scripts/n8n-e2e-verify.mjs contract && … n8n`. All 12 files imported and published, `n8n start`, and events produced through the staff API and the WF01 webhook. | **Final run: contract 36/36, n8n 40/40**. Each of the 12 workflows has a successful finished execution in n8n's own log (WF04/WF10 included). n8n's process group and any in-flight CLI process groups are stopped, and every imported workflow is unpublished, on all paths. Every job type claimed by its workflow's own schedule and executed (`SUCCEEDED`, executor `N8N`); retries with backoff, dead-letter, lease ownership, duplicate delivery, tenant isolation; 0 cross-executor runs; WF06/WF09 run once via the CLI. Details and screenshots: [`docs/live-ai-and-n8n-verification.md`](../docs/live-ai-and-n8n-verification.md) §4 |
| Docker Compose stack | **Not run here** (no Docker daemon in the build environment) |

Note: the npm package `n8n@2.49.9` requires **Node.js ≥ 24** when run outside Docker (verification used Node 24.23.0 with `isolated-vm` rebuilt). The official Docker image bundles its own Node runtime.

## Licensing
n8n is distributed under the **Sustainable Use License** (fair-code). Running it internally for your own business is permitted; embedding, white-labelling or offering n8n as part of a commercial SaaS requires reviewing n8n's license terms (and possibly an enterprise/embed agreement). ClinicFlow does not embed the n8n editor.
