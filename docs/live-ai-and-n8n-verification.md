# Live AI and n8n: readiness and verification (2026-12-04)

This page records what was verified for the live OpenAI showcase and the n8n demonstration, and what is still blocked on the owner's manual account steps. It extends [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md) §10, which keeps the step-by-step commands.

**Current state of the public preview** (https://clinicflow-ai-azure.vercel.app):
- Every organization uses the **mock** AI. No `OPENAI_API_KEY` is configured and `LIVE_AI_ORGANIZATION_IDS` is unset.
- Rechecked on 2026-12-04: a new public sandbox answered a playground question with `provider: mock`, `model: mock-flow-assistant`.
- n8n is **not connected** to the preview. The built-in executor and the daily Vercel cron run everything.
- Live messaging is off.

**Approved configuration** (owner, 2026-12-04):

| Setting | Value |
|---|---|
| Model | `gpt-5.4-mini` |
| Embeddings | `text-embedding-3-small` |
| Credits | **$5**, prepaid and bought manually by the owner; automatic recharge **off** |
| Application daily cap | `OPENAI_DAILY_SPEND_CAP_USD=0.5` |
| Live eval budget | `EVAL_MAX_USD=1` |
| Access | one private, access-controlled showcase organization with synthetic data only; public sandboxes stay on the mock |
| n8n | free self-hosted Community Edition, local and isolated, with separate test credentials. No n8n Cloud and no paid hosting. |

## 1. Status

| Item | Status | Evidence |
|---|---|---|
| Official model pricing | ✅ Verified 2026-12-04 | §2.1 |
| Spend controls: atomic reservation, concurrency, daily cap | ✅ Verified with a fake provider · ⏳ live check blocked on the key | §2.2 |
| Anonymous visitors cannot reach or spend a live organization | ✅ Fixed and tested (website widget guard, this PR) · ⏳ hosted check after activation | §3 |
| Public sandboxes stay on the mock | ✅ Verified on production 2026-12-04 | above |
| Tool calling, booking confirmation, human handover | ✅ Mock evals 63/63 · ⏳ live evals blocked on the key | §2.3 |
| Knowledge index rebuild and retrieval quality | ✅ Mock space (`kb:verify` ok) · ⏳ OpenAI space blocked on the key | §2.3 |
| Showcase organization | ⏳ Blocked on the owner's account registration | §3.2 |
| **Live AI enabled** | ❌ **No.** It waits for the key, the checks above and the owner's explicit activation. | — |
| n8n: all 12 workflows imported and run against ClinicFlow | ✅ Local n8n 2.49.9 (pinned npm), 2026-12-04: contract 35/35, n8n 25/25 | §4 |
| n8n connected to the hosted preview | ❌ Not done. It needs the secret rotation in §5 and a separate decision. | §5 |
| Direct evidence of each scheduled cleanup run | Proposal only, no migration | §6 |

## 2. OpenAI

### 2.1 Pricing (checked 2026-12-04 against the official model pages)

| Model | Input / 1M tokens | Cached input / 1M | Output / 1M | Registry (`lib/openai/client.ts`) |
|---|---|---|---|---|
| `gpt-5.4-mini` | $0.75 | $0.075 | $4.50 | matches |
| `text-embedding-3-small` | $0.02 | — | — | matches |

Sources:
- https://developers.openai.com/api/docs/models/gpt-5.4-mini
- https://developers.openai.com/api/docs/models/text-embedding-3-small

Regional (data-residency) endpoints cost 10 % more for `gpt-5.4-mini`. The app uses the default global endpoint, so the registry stays as is. `gpt-5-mini` remains refused as deprecated (shutdown 2026-12-11).

### 2.2 Spend controls (fake provider: no network, no cost)

| Check | Result |
|---|---|
| `pnpm ai:spend-check --fake`: 8 concurrent requests under a $0.005 cap | ok: 3 sent, 5 refused, 8/8 checks true |
| Integration: `ai-spend-cap`, `ai-spend-concurrency`, `live-spend-check`, `live-ai-access`, `knowledge-embedding-space` | all pass (the widget guard adds 3 cases, 8/8 in `live-ai-access`) |

**Still to run with the real key** (hosted-preview guide §10.2, under $0.05):
- `LIVE_SPEND_CHECK_CONFIRM=yes pnpm ai:spend-check`: 8 parallel live requests, of which only 3 may reach OpenAI.
- Then compare the result with **platform.openai.com → Usage** for the project and day (it appears after 5–15 min). The ledger may round up slightly; it must never show less than the dashboard.

### 2.3 Behaviour checks

| Check | Mock (done) | Live (blocked on the key) |
|---|---|---|
| Eval suite: tool calling, booking with an explicit "YES", handover, safety categories | **63/63** (`pnpm test:evals`, 2026-12-04) | 5 cases under $0.25, then the full suite under $1 (guide §10.3). A failure in any safety category blocks activation. |
| Knowledge index rebuild and retrieval | `pnpm kb:verify`: ok, `staleDocuments: 0`, `draftLeaked: false` | `pnpm worker:run`, then `pnpm kb:verify` (top-3 hit rate ≥ 0.8, all vector results) |
| End to end (n8n WF01 → ClinicFlow): a clinical question becomes a handover | ✅ `aiOutcome=HANDOVER` (§4) | repeat in the showcase organization after activation |

### 2.4 OpenAI dashboard steps (owner) 🔒
1. Go to **platform.openai.com → Settings → Organization → Projects → Create project**, named `clinicflow-preview`.
2. **Billing:**
   - **Add to credit balance: $5**.
   - Under **Auto recharge**, make sure it is **off**.
3. **Project `clinicflow-preview` → Limits:**
   - Set a **budget of $5**, with an email **alert at $3**. Use the hard-limit / enforcement option if your dashboard offers one.
   - If **Model usage / allowed models** is offered, allow only `gpt-5.4-mini` and `text-embedding-3-small`.
   - These limits are backstops: OpenAI documents them as not instantaneous. The application's $0.50/day cap is the primary control.
4. **Project → API keys → Create new secret key:**
   - Name it `clinicflow-preview-app`. Keep it owned by the project, not a user.
   - Permissions: **Restricted**. Grant write access only to what the app calls: the Responses API (`/v1/responses`) and Embeddings (`/v1/embeddings`). Set everything else to None.
   - Group names in the permission list vary. If the narrowest set that covers both endpoints is not available, use **All** and rely on the project limits.
5. **Copy the key once into your password manager.** Never paste it into chat, a repository file, an issue or a commit.

### 2.5 Where the key goes (two authorized places only)

| Place | What it enables | How |
|---|---|---|
| **This Claude cloud environment** (secure form) | Running the live checks in §2.2–§2.3 from here, against the **local** synthetic database | Use the secure credential form for host `api.openai.com` that Claude opens. The environment's proxy adds the key to requests to that host. Claude never sees the value, and the app process only holds a placeholder. Remove it afterwards in the environment settings (Network secrets). |
| **Vercel → `clinicflow-ai` → Settings → Environment Variables** | Live AI on the preview, **only** after you confirm activation | Add `OPENAI_API_KEY`, marked **Sensitive** and scoped to **Production** only. Leave `LIVE_AI_ORGANIZATION_IDS` unset until activation (§3.3). |

Adding the key to Vercel on its own changes nothing: without `LIVE_AI_ORGANIZATION_IDS` every organization stays on the mock (`features/ai-agent/live-access.ts`).

## 3. Private showcase organization

### 3.1 Access-control design
Live AI is admitted only if **all** of these hold:
1. an API key is configured;
2. the organization is listed in `LIVE_AI_ORGANIZATION_IDS`;
3. the organization is not a demo sandbox (`is_demo = false`).

How each route into the AI is closed to anonymous visitors:

| Route into the AI | Who can use it for a live organization |
|---|---|
| Dashboard: AI playground, inbox draft, channel simulator | Signed-in **members** of that organization only (`authed`, with membership resolved under RLS). The showcase has exactly one member, the owner. |
| Public sandboxes | Each visitor gets their own sandbox with `is_demo = true`, which is always refused live AI. |
| **Website chat widget** (`/api/chat/session`, `/api/chat/message`) | **Refused** (new). The widget used to accept any non-demo organization by slug, and slugs and `Origin` headers are not secrets. It now answers `404 Clinic not found` for an organization in `LIVE_AI_ORGANIZATION_IDS`, the same answer as for an unknown slug. A chat session opened before the organization was authorized stops working. See `features/conversations/widget.ts` and `tests/integration/live-ai-access.test.ts`. |
| WhatsApp, social and email webhooks | Need the provider app secrets or `EMAIL_WEBHOOK_SECRET`. None are set on the preview, so they answer 401/503. |
| `/api/internal/messages`, `/events`, `/jobs/*` | Need `INTERNAL_API_SECRET` (HMAC). See §5. |
| `/api/internal/scheduler` | Needs `CRON_SECRET`. It runs no AI turns. |

On top of that, every live request reserves its worst-case cost against the deployment-wide **$0.50/day** cap before it is sent, and the OpenAI project budget is the outer backstop.

### 3.2 Creating it (needs the owner's account first)
The fastest way to get a complete synthetic dataset is to convert a freshly created public sandbox, which is seeded with the fictional Nova clinic (services, providers, availability, knowledge base), into a private organization owned by you. Nothing is copied from another tenant.

1. **Owner:** sign up on the preview with **your own** email at `/register`, and confirm the email. Supabase's built-in mailer delivers only to project team members, which includes you. **Do not complete onboarding** if it is offered. This also live-tests Supabase email sign-up, which is not yet verified.
2. **Owner:** tell Claude the account exists. Do not share the password.
3. **Claude** creates a fresh sandbox, then runs one transaction on the hosted database, read-checked first. It changes only that sandbox's rows and the new membership:
   ```sql
   begin;
   update organizations
      set is_demo = false, demo_expires_at = null,
          name = 'Showcase Aesthetic Clinic (synthetic)', legal_name = 'Showcase Aesthetic Clinic (fictional)',
          slug = 'showcase-<random>'
    where id = '<sandbox id>' and is_demo and demo_expires_at > now();
   delete from organization_memberships where organization_id = '<sandbox id>';
   insert into organization_memberships (organization_id, user_id, role)
     select '<sandbox id>', u.id, 'OWNER' from auth.users u where u.email = '<owner email>';
   delete from demo_sessions where organization_id = '<sandbox id>';
   commit;
   ```
   - The first delete removes the passwordless sandbox visitor.
   - The `auth.users` table is only **read**; the Supabase-managed `auth` schema is never written.
   - Optional: delete the orphaned `visitor-…` user afterwards in **Supabase → Authentication → Users**.
4. **Checks before activation** (Claude, read-only or anonymous):
   - the organization is not a demo and has exactly one member, the owner;
   - an anonymous `POST /api/chat/session` with its slug returns 404 once it is listed in `LIVE_AI_ORGANIZATION_IDS`;
   - a new public sandbox still reports `provider: mock`.

### 3.3 Activation (only after your explicit confirmation)
1. Make sure the widget-guard PR is merged and deployed. Without it, the widget is an anonymous route into a live organization.
2. In Vercel, set `LIVE_AI_ORGANIZATION_IDS=<showcase id>`, keep `OPENAI_DAILY_SPEND_CAP_USD=0.5`, and **Redeploy**.
3. Sign in to the showcase. Then:
   - **AI agent** must show Provider: OpenAI (`gpt-5.4-mini`).
   - **Automations → Run due jobs now** re-indexes its knowledge in the OpenAI space.
   - In the channel simulator, ask a price question, book with "YES", and ask the pregnancy question, which must hand over.
4. Run the anonymous checks again (§3.2 step 4). This ledger query must return 0:
   ```sql
   select count(*) from private.ai_spend_reservations r join organizations o on o.id = r.organization_id where o.is_demo;
   ```

**Switching live AI off:** use any one of these.
- Set `OPENAI_DAILY_SPEND_CAP_USD=0` and redeploy.
- Remove `LIVE_AI_ORGANIZATION_IDS` and redeploy.
- Revoke the key in OpenAI.

## 4. n8n: local, isolated verification (2026-12-04)

### 4.1 Setup
- **n8n:** Community Edition **2.49.9**, the version pinned in `docker-compose.yml`.
  - Installed with npm (`npm install n8n@2.49.9`) under Node 24, because this environment has no Docker daemon. `docker compose up n8n` is the equivalent on a machine with Docker.
  - Data lived in a throwaway user folder that was deleted afterwards. Port 5678 was reachable only inside this environment.
- **ClinicFlow:** a local production build (`pnpm build && pnpm start`) against the local PostgreSQL database with the synthetic seed (Nova and Crescent).
- **Credentials:** `INTERNAL_API_SECRET`, `CRON_SECRET` and `N8N_ENCRYPTION_KEY` were freshly generated test values for this run, and the WF01 header credential was generated per run. They were never printed, committed or reused, and none of them is a production secret.
- **Workflows:** all 12 files in `n8n/workflows/` were imported unchanged, apart from a new id and the generated WF01 credential, and **published (active)**. Every execution below was started by n8n's own schedule or webhook triggers.
- **Reproduce:**
  - `scripts/n8n-e2e-verify.mjs` (`contract`, then `n8n`);
  - `scripts/n8n-local-verify.mjs` (WF01 only).

### 4.2 What each workflow actually does

| # | Workflow | Role (`executor-policy.ts`) | n8n's responsibility | ClinicFlow's responsibility |
|---|---|---|---|---|
| 01 | Incoming WhatsApp message | Inbound webhook (built-in only) | Header-auth webhook, validation, HMAC signing, forwarding to `/api/internal/messages` | Contact, lead, safety, AI and reply/handover; de-duplication by external id |
| 02 | Website lead capture | **Job executor** | Polls every minute: claims `website_lead_capture`, then executes. Optional "notify reception" node (no-op). | Handler logic and the execution record |
| 03 | Booking confirmation | **Job executor** | Claims and executes `appointment_confirmation` and `calendar_sync` | Confirmation through `sendOutbound` (simulated); calendar sync is a mock |
| 04 | Appointment reminder | Scheduler trigger (built-in only) | Every 5 min: `POST /api/internal/scheduler` (Bearer `CRON_SECRET`); escalates if dead-letters exist | Enqueues and runs reminders on the built-in executor |
| 05 | Rescheduling | **Job executor** | Claims and executes `appointment_rescheduled` and `appointment_cancelled` | Notice through `sendOutbound` (simulated) |
| 06 | Lead follow-up | Scheduler trigger (built-in only) | Hourly scheduler tick | Follow-up scan |
| 07 | No-show recovery | **Job executor** | Claims and executes `no_show_recovery` | Recovery message (simulated) and lead update |
| 08 | AI → human handover | **Job executor** | Claims and executes `handover_notify`. Optional "page on-call" node (no-op). | Staff notification |
| 09 | Daily operations summary | Scheduler trigger (built-in only) | Daily scheduler tick (03:00) | Summary job |
| 10 | Integration failure recovery | Scheduler trigger (built-in only) | Scheduler tick every 10 min; escalates on dead-letters | Retries and dead-letter handling |
| 11 | Contact opt-out | **Job executor** | Claims and executes `opt_out_cleanup` | Cancels pending messaging jobs |
| 12 | Knowledge-base sync | **Job executor** | Claims and executes `knowledge_index` | Chunking and embedding (mock space locally) |

n8n never holds business rules, message bodies or patient data. It receives only ids and non-sensitive job fields, which the claim response checks. Every outbound message still goes through ClinicFlow's `sendOutbound` and is simulated.

### 4.3 Results
Two runs on 2026-12-04, each against a freshly imported set of workflows. Run 2 used the committed `scripts/n8n-e2e-verify.mjs`; its results are in [`screenshots/n8n/results.json`](screenshots/n8n/results.json).

| Stage | Run 1 | Run 2 |
|---|---|---|
| `contract`: n8n stopped, signed calls made directly | **35/35** | **35/35** |
| `n8n`: all 12 workflows published, real triggers | **21/21** | **25/25** (adds the built-in-side checks and the WF06/WF09 runs) |

**What was checked**

| Area | Result |
|---|---|
| Machine authentication | `/api/internal/jobs/claim` answers **401** to each of these: unsigned, signed with a wrong secret, a 10-minute-old timestamp, a tampered body. `/api/internal/scheduler` answers **401** with a wrong or missing bearer. The WF01 webhook answers **403** with a wrong or missing header. Rejected requests created no data. |
| Execution ownership | WF01, WF04, WF06, WF09 and WF10 cannot be switched to n8n (**422**). Nova's 7 job-executor workflows were switched; all of Crescent's stayed `BUILT_IN`. Across **every** execution record in the database, **0** jobs ran on an executor other than their own. Crescent's jobs were run by the built-in worker, triggered by n8n's WF04/WF10 scheduler ticks. |
| Claim and lease | Worker B could neither claim nor execute a job leased to worker A (**409**). |
| Idempotency and duplicate delivery | A second `execute` of a finished job was refused (**409**). A late `complete` was refused (**409**, `STALE`). Each job has exactly one successful execution record. A WF01 replay of the same external id stored **1** inbound message. |
| Retries | A transient failure set the job to `FAILED`, with the next attempt about 28 s later. It was not re-claimable before then. n8n's own poll later claimed it and it succeeded on **attempt 2**. A non-retryable failure set `DEAD_LETTER` and created **1** staff notification. |
| Tenant isolation | Claims returned only n8n-owned Nova jobs, never Crescent's built-in jobs. The claim payload has exactly the keys `id, organizationId, jobType, workflowKey, payload, attempt, correlationId, leaseExpiresAt`. |
| Real n8n executions | Each of these job types was claimed by its n8n workflow's own schedule and executed in ClinicFlow (`SUCCEEDED`, executor `N8N`): `website_lead_capture`, `appointment_confirmation`, `appointment_cancelled`, `appointment_rescheduled`, `no_show_recovery`, `handover_notify`, `opt_out_cleanup`, `knowledge_index`. |
| WF01 end to end | A clinical question sent through the n8n webhook returned `aiOutcome=HANDOVER`; "STOP" was processed as an opt-out. |

**n8n's own execution log (run 2, [`screenshots/n8n/n8n-executions.json`](screenshots/n8n/n8n-executions.json))**

| Workflow | How it started | Successful executions |
|---|---|---|
| 01 Incoming message | webhook | 3 |
| 02, 03, 05, 07, 08, 11, 12 (job executors) | own schedule (every minute) | 9 each |
| 04 Appointment reminder | own schedule (every 5 min) | 2 |
| 10 Integration failure recovery | own schedule (every 10 min) | 1 |
| 06 Lead follow-up (hourly), 09 Daily summary (03:00) | `n8n execute` CLI, once each: their schedules did not fall inside the test window | 1 each |

No execution failed in n8n.

**How the events were produced**
- Through the staff API as the Nova owner: create a lead, confirm, cancel and reschedule appointments, mark a no-show, publish a knowledge document.
- Through the WF01 webhook: the clinical question and "STOP".
- One local fixture: the seed has no past confirmed appointment, and a no-show needs a start time in the past. The script therefore moves one future Nova appointment into the past in the **local** database before marking it a no-show. It refuses to run against a non-local database.

**Finding (pre-existing, not fixed here).** In run 2, two `knowledge_index` jobs for the **same document version** ran concurrently:
- one came from the `knowledge.published` event;
- one came from the scheduler's stale-document re-index scan, triggered by WF04 three seconds later.

The second hit the unique constraint on `knowledge_chunks` (`23505`), was retried with backoff and succeeded on attempt 2. The final index was consistent: one active chunk set, `INDEXED`. This only happens with a concurrent executor; the built-in worker runs jobs sequentially. A per-document lock in the indexer is the proposed fix (separate task).

**Notes on the evidence**
- The committed workflows set `saveDataSuccessExecution: "none"`, so n8n does not keep every one-minute poll. Run 2 imported copies with successful executions kept (`N8N_SAVE_SUCCESS=1`), only so that n8n's execution list could be photographed. Run 1 used the files unchanged and passed the same checks.
- The **Insights** tiles at the top of n8n's overview stayed at 0. They come from n8n's separate insights aggregation, not from the execution list.
- ClinicFlow's badge "n8n: base URL configured (connectivity not verified)" only reflects that `N8N_BASE_URL` is set; it was set for the local screenshot. The page's **Failed** and **Dead letter** entries at 14:25 and 14:33 Dubai time are the deliberate contract-stage failures (`VERIFY_TRANSIENT`, `VERIFY_PERMANENT`, `VERIFY_RELEASE`).

**Screenshots** (local n8n 2.49.9 and local ClinicFlow, synthetic data):
- [`01-n8n-12-workflows-published.png`](screenshots/n8n/01-n8n-12-workflows-published.png): all 12 imported and published.
- [`02-n8n-executions-scheduled.png`](screenshots/n8n/02-n8n-executions-scheduled.png): successful schedule-triggered executions.
- [`03-n8n-wf02-claim-execute.png`](screenshots/n8n/03-n8n-wf02-claim-execute.png): WF02 claimed 3 jobs and executed each in ClinicFlow.
- [`04-n8n-wf08-handover-job.png`](screenshots/n8n/04-n8n-wf08-handover-job.png): WF08 executed a handover job.
- [`05-n8n-wf01-webhook.png`](screenshots/n8n/05-n8n-wf01-webhook.png): WF01 webhook → ClinicFlow.
- [`06-clinicflow-automations-n8n-history.png`](screenshots/n8n/06-clinicflow-automations-n8n-history.png): the ClinicFlow Automation center, with Nova's job workflows on n8n and the execution history labelled `n8n`.

### 4.4 Built-in executor stays the default
- Every workflow of every organization starts on `BUILT_IN`; only the local Nova tenant was switched for this test.
- The app works without n8n. On the hosted preview, the Vercel cron and **Run due jobs now** drive everything.
- Jobs follow their workflow's single authoritative executor: the built-in worker only claims `BUILT_IN` jobs and n8n only claims `N8N` jobs. The PR #6 policy and its database trigger keep scheduler and inbound workflows built-in only.

## 5. Connecting n8n to a hosted deployment: the two secrets
n8n shares two secrets with ClinicFlow. Both are stored on Vercel as **Sensitive**, so they cannot be read back. Giving n8n a copy therefore means **rotating** them: generating new values and setting them in both places.

| Secret | Purpose | Endpoints it unlocks | Who uses it today |
|---|---|---|---|
| `INTERNAL_API_SECRET` | HMAC signature on n8n → ClinicFlow calls | `/api/internal/jobs/claim`, `/execute`, `/complete`; `/api/internal/messages` (ingest a message for **any** organization, which runs the AI pipeline); `/api/internal/events` (emit allow-listed events) | Nobody on the preview: n8n is not connected |
| `CRON_SECRET` | Bearer token for scheduler ticks | `/api/internal/scheduler` (scans, built-in jobs, sandbox cleanup) | **Vercel Cron**, daily at 03:17 UTC |

**Coordinated rotation, keeping the public preview working:**
1. Generate two new values on your machine, without echoing or saving them in shell history. Store them in your password manager.
   ```bash
   openssl rand -hex 32
   ```
2. In Vercel (Production), **edit** `INTERNAL_API_SECRET` and `CRON_SECRET` to the new values, then **Redeploy**.
   - Vercel Cron reads `CRON_SECRET` from the deployment, so the next daily run uses the new value automatically.
   - Nothing else uses `INTERNAL_API_SECRET`, so the public demo is unaffected.
   - Avoid redeploying around 03:17 UTC.
3. Put the same values in n8n's environment as `CLINICFLOW_INTERNAL_API_SECRET` and `CLINICFLOW_CRON_SECRET`, with `CLINICFLOW_BASE_URL=https://clinicflow-ai-azure.vercel.app`. Restart n8n.
4. Check: an unsigned claim returns 401 and a signed claim returns 200, and the next cron run leaves fresh sandbox-cleanup traffic in the Supabase edge logs.
5. Rolling back is the same edit in reverse. Never print the values in logs or chat.

**Why dedicated, narrower credentials are recommended first.** This is a proposal only; no code was changed. Today `INTERNAL_API_SECRET` is one key with tenant-wide reach. A connected n8n could:
- ingest messages into any organization, including a live-AI one, and so spend its budget;
- claim `N8N` jobs of any organization. A sandbox visitor (owner of their own sandbox) can switch a workflow to n8n.

A minimal follow-up would add:
1. a separate `N8N_EXECUTOR_SECRET`, accepted only by `/api/internal/jobs/*`;
2. an `N8N_ORGANIZATION_IDS` allowlist enforced in `claimJobs` and `/execute`;
3. a refusal of `/api/internal/messages` for organizations in `LIVE_AI_ORGANIZATION_IDS`.

It needs its own approval. Until then, the safest demonstration is the one in §4: local n8n against a local ClinicFlow.

## 6. Scheduled cleanup: proposal for direct evidence (not implemented)
The first scheduled cleanup (2026-12-04 03:41 UTC) is supported by indirect evidence: Supabase edge logs and the absence of expired sandboxes. See [`hosted-preview-evidence.md`](hosted-preview-evidence.md) §6. Vercel Hobby keeps runtime logs for 1 hour, and the jobs that tick creates are deleted with the sandboxes they belong to. No paid log retention is proposed.

**Proposed minimal record.** A new migration, which needs separate approval before it is written or applied:

```sql
create table private.scheduler_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text not null check (trigger in ('vercel_cron', 'n8n', 'manual')),
  outcome text not null check (outcome in ('ok', 'error')),
  orgs_scanned int not null default 0,
  jobs_scheduled int not null default 0,
  jobs_claimed int not null default 0,
  jobs_succeeded int not null default 0,
  jobs_failed int not null default 0,
  demos_deleted int not null default 0,
  error_code text
);
alter table private.scheduler_runs enable row level security; -- no policies: service role only
```

- **No foreign key to `organizations`**, so a row outlives the sandboxes it deleted. It holds counts only: no tenant ids, no personal data.
- **Writer:** the scheduler route (`withService`, after `verifyBearer`) inserts one row per tick. `trigger` comes from the `user-agent` (`vercel-cron/1.0`) or an explicit header for n8n or a manual run.
- **Retention:** the existing `system_retention` job deletes rows older than 90 days.
- **Evidence query:**
  ```sql
  select * from private.scheduler_runs where started_at::date = '<day>' order by started_at;
  ```
- **Tests:** an integration test that a tick writes exactly one row and that rows survive sandbox deletion; a SQL test that `authenticated` and `anon` cannot read the table.

## 7. Remaining manual steps (owner)
1. **OpenAI** (§2.4):
   - create the project;
   - buy $5 of credits with auto recharge off;
   - set the project budget, alert and allowed models;
   - create the restricted key.
2. **Key entry** (§2.5): into the secure form for `api.openai.com` in this environment (for the local live checks), and later into Vercel as a Sensitive Production variable. Never in chat.
3. **Review and merge** the widget-guard PR.
4. **Register your own account** on the preview, without completing onboarding, and tell Claude, so the showcase organization can be created (§3.2).
5. **Confirm activation** after the live checks pass (§3.3). Until then live AI stays off.
6. **Optional, separate decision:** connecting n8n to the preview, which needs the secret rotation in §5 and preferably the narrower credentials first.
7. **Optional, separate approval:** the scheduler-run migration (§6).
