# Live AI and n8n: readiness and verification (2026-12-04)

This page records what was verified for the live OpenAI showcase and the n8n demonstration, and what is still blocked on the owner's manual account steps. It extends [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md) §10, which keeps the step-by-step commands.

**Current state of the public preview** (https://clinicflow-ai-azure.vercel.app):
- Every organization uses the **mock** AI. No `OPENAI_API_KEY` is configured and `LIVE_AI_ORGANIZATION_IDS` is unset.
- Rechecked on 2026-12-04: a new public sandbox answered a playground question with `provider: mock`, `model: mock-flow-assistant`.
- n8n is **not connected** to the preview. The built-in executor and the daily Vercel cron run everything.
- Live messaging is off.
- **Release of PR #8** (merge commit `5cd39a0`, 2026-12-05): post-merge CI succeeded, the production deployment is READY, the remote smoke suite passed 12/12, a new public sandbox still answers with `provider: mock`, and Vercel still has no `OPENAI_API_KEY` and no `LIVE_AI_ORGANIZATION_IDS`.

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
| Anonymous visitors cannot reach or spend a live organization | ✅ Security review of every route into the AI; widget and body-supplied organization ids refused for live organizations; the widget is closed for a private showcase from the moment of conversion, before activation; tested · ⏳ hosted check after activation | §3.1 |
| Public sandboxes stay on the mock | ✅ Verified on production 2026-12-04 | above |
| Tool calling, booking confirmation, human handover | ✅ Mock evals 63/63 · ⏳ live evals blocked on the key | §2.3 |
| Knowledge index rebuild and retrieval quality | ✅ Mock space (`kb:verify` ok) · ⏳ OpenAI space blocked on the key | §2.3 |
| Showcase organization | ✅ Conversion procedure hardened and rehearsed locally (lifecycle, access and concurrency, 21/21) · ⏳ blocked on the owner's account and approval to run it | §3.2 |
| **Live AI enabled** | ❌ **No.** It waits for the key, the checks above and the owner's explicit activation. | — |
| n8n: all 12 workflows imported and run against ClinicFlow | ✅ Local n8n 2.49.9 (pinned npm), final run 2026-12-04 on the merged code (`52d090d`: this branch plus PR #9): contract **36/36**, n8n **40/40**, each of the 12 with a successful completed execution in n8n's own log | §4 |
| n8n connected to the hosted preview | ❌ Not done, by decision: n8n stays local and free. A future hosted connection needs dedicated, narrowly scoped credentials first (§5). | §5 |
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
| Integration: `ai-spend-cap`, `ai-spend-concurrency`, `live-spend-check`, `live-ai-access`, `knowledge-embedding-space` | all pass (the widget and machine-endpoint guards add 7 cases: 12/12 in `live-ai-access`) |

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

### 3.1 Access-control design and security review (2026-12-04)
Live AI is admitted only if **all** of these hold:
1. an API key is configured;
2. the organization is listed in `LIVE_AI_ORGANIZATION_IDS`;
3. the organization is not a demo sandbox (`is_demo = false`).

In this deployment an organization on that list is a **private showcase**. Every entry point that names its organization itself, instead of taking it from a verified membership, refuses it, with the same answer as for an unknown organization (`isLiveAiOrganization`, `features/ai-agent/live-access.ts`).

The review went through every code path that reaches a model or an embedding call (`runAgentTurn`, `processInboundMessage`, `searchKnowledge` and the knowledge indexer).

| Route into the AI | Who can use it for a live organization | Evidence |
|---|---|---|
| Dashboard: AI playground, inbox draft, channel simulator, knowledge search | Signed-in **members** only. The organization comes from a membership verified under RLS; a forged `cf_org` cookie is ignored (`lib/auth/context.ts`). Members are added only by the owner's invitation, sent to a confirmed email. | code review |
| Public sandboxes (`/api/demo/session`) | Each visitor gets a separate sandbox (`is_demo = true`), which is always refused live AI. Visitors cannot create permanent organizations (`/api/onboarding`). | `live-ai-access.test.ts`; production check |
| **Website chat widget** (`/widget/<slug>`, `/api/chat/session`, `/api/chat/message`, `/api/chat/messages`) | **Refused.** The slug and `Origin` are not secrets, so a live organization answers `404 Clinic not found`, like an unknown slug. A session opened before the organization was listed stops working (401). A **private showcase** (`settings.privateShowcase`, set by the conversion) is refused the same way **from the moment it is converted**, before live AI is activated, and the widget page answers 404 without showing its name. | `live-ai-access.test.ts` (3 cases); `showcase-conversion.test.ts` |
| **`/api/internal/messages`, `/api/internal/events`** (HMAC with `INTERNAL_API_SECRET`) | **Refused for live organizations** (new in this review). Both take `organizationId` from the request body. n8n WF01 forwards that id from its own webhook caller, so a WF01 credential would otherwise let its holder aim live AI, or live re-embedding, at the showcase. The answer is `404 Organization not found`, the same as for a forged or unknown id. | `live-ai-access.test.ts` (4 cases; both fail without the fix) |
| `/api/internal/jobs/*` | Jobs are created by the app itself. A live organization's workflows stay on the built-in executor unless the owner switches them. | executor-policy tests |
| WhatsApp, social and email webhooks | Fail closed without a provider secret. The preview has none (`WHATSAPP_APP_SECRET`, `SOCIAL_APP_SECRET` and `EMAIL_WEBHOOK_SECRET` are unset, checked in Vercel 2026-12-04), and has **no LIVE integration connection** (hosted read-only query). Never connect a live channel to the showcase. | code review; Vercel env names; SQL |
| `/api/internal/scheduler` | Needs `CRON_SECRET`. It runs no AI turn; it only re-indexes stale documents of organizations whose members published them. | code review |

On top of that, every live request reserves its worst-case cost against the deployment-wide **$0.50/day** cap before it is sent. The OpenAI project budget is the outer backstop.

**Authorization assessment on the final code (2026-12-05, main `5cd39a0` plus the showcase hardening).** Every route under `app/api` was classified by how it determines its organization:
- **Member routes** (dashboard, AI playground, inbox draft, channel simulator, knowledge, settings, automations): all go through `authed()`, which takes the organization from an **ACTIVE** membership verified under RLS and checks the permission server-side. A suspended membership grants nothing.
- **Public routes**: sign-in and registration (rate limited), `/api/demo/session` (creates a new, separate sandbox), the widget routes (refused for live organizations and private showcases), and invitation acceptance. Acceptance requires a signed-in account whose **confirmed** email matches the invitation, and only a `PENDING`, unexpired invitation.
- **Machine routes** (`/api/internal/*`, `/api/webhooks/n8n`, `/api/webhooks/email`): HMAC with secrets the preview does not have, or `CRON_SECRET`. Body-supplied organization ids are refused for live organizations.
- **Channel webhooks** (WhatsApp, social, email) route only through an `integration_connections` row: WhatsApp and social need `mode = 'LIVE'` and an `external_account_id`, and email needs a configured `inboundAddress`. Sandboxes are seeded with MOCK connections that have none of these, and the conversion now **refuses** a sandbox that has one.
- **Sessions:** demo visitors and sign-ins get an app session (`private.auth_sessions`). Supabase Auth sessions exist only for accounts with a password or a confirmed mailbox, and the synthetic staff have neither. Membership is what grants access either way; deleting sessions is defence in depth.

Residual note: accepting an invitation re-activates an existing membership for that user. After conversion only the owner can invite, so this needs the owner's own action.

**What this assessment is and is not.** It was done by Claude, in the same development sessions as the code (a focused sub-agent review on 2026-12-04 plus this pass). The **standalone Codex security review was not performed**: the three `@codex security review` requests on PR #8 each produced an ordinary Codex code review (zero findings at the final commit), not a security review. There has been no independent third-party review. Repeat this assessment on the exact commit that will be deployed **before** live activation (§3.3 step 1).

### 3.2 Creating it (procedure, hardened and rehearsed locally; not yet run on the preview)
The showcase is a **freshly opened public sandbox, converted** into a permanent private organization owned by you. Nothing is copied from another tenant.

**Why conversion rather than creating a dedicated organization directly.** A direct creation would also be safe, but on the preview it needs one of two things:
- running the TypeScript seeder (`seedOrganization`) with the hosted service-role database credentials and the Supabase Admin API, which Claude does not have and which you asked not to share; or
- a new admin endpoint, which is new attack surface on a deployment that is meant to stay minimal.

The conversion needs neither. It is one guarded SQL block, run once through the authorized Supabase connection after you approve it, and it yields the full synthetic Nova dataset (services, providers, availability and the knowledge base that `kb:verify` checks). Its risks come from the sandbox's past: a visitor, staff identities, invitations, widget chats and channel connections. They are removed by choosing a sandbox that **Claude opens itself immediately before the conversion**, so no third party has ever held it, and by the hardening below, which holds even if that assumption failed.

The block is [`scripts/sql/showcase-conversion.sql`](../scripts/sql/showcase-conversion.sql). It is all-or-nothing, and **it is never run on the preview without your explicit approval for that run.**

**Hardening and local rehearsal.** `tests/integration/showcase-conversion.test.ts` runs that exact SQL against a local database, 21/21 passing. Before converting, the test leaves behind what a sandbox can accumulate: a pending invitation, an open widget chat, and sessions for the visitor and for a staff identity.

| Concern | Verified |
|---|---|
| Guards: unknown or unconfirmed owner, a demo visitor as owner, an invalid slug, a non-sandbox organization, a sandbox expiring within 30 minutes, a second run | each **refused, nothing changed** |
| A member who is not the visitor or a passwordless synthetic staff identity (for example someone who accepted a sandbox invitation) | **refused, nothing changed** |
| A channel connection a webhook could route to (LIVE, `external_account_id`, or an email `inboundAddress`) | **refused, nothing changed** |
| Outstanding invitations | every `PENDING` invitation becomes `REVOKED`; the old link's token is not accepted |
| Former visitor | membership, `demo_sessions` row and every app session removed. Cannot see the organization under RLS. |
| Retained synthetic staff | kept, because the synthetic leads and conversations refer to them, but **SUSPENDED**, with their app sessions deleted. They have no password and an undeliverable `@staff.clinicflow.example` email. Under RLS they see nothing, and they stay on the mock even with a key and the showcase listed. |
| Owner | the email-confirmed owner is the **only ACTIVE member**. The block checks this as a postcondition. |
| Anonymous widget | closed **immediately**, before activation: opening a session answers 404, the widget page answers 404, and every existing widget session is deleted, so old tokens fail. The flag cannot be removed through the settings API, which only merges its own keys. |
| Expired-sandbox cleanup | the showcase **survives** (`is_demo = false`, no expiry) with its services and knowledge base intact; a real expired sandbox in the same run is still removed |
| Sandbox reset | refused, both for the former visitor and for the owner |
| Live gate | stays on the mock until listed. Once listed: live for the owner only; `UNKNOWN_ORGANIZATION` (mock) for the former visitor and for the staff. |
| Requests racing the conversion (the transaction is held open while the visitor acts) | an invitation the visitor creates during the conversion is refused; a staff membership it re-activates stays suspended; an invitation accepted during the conversion is refused. The first two **failed before the fix**: the block now locks `organization_memberships` and `organization_invitations` against writes (`SHARE ROW EXCLUSIVE`, at most 5 s wait) before its checks. |
| Direct database access (the `authenticated` and `anon` roles the Supabase Data API uses) | the former visitor and the suspended staff cannot update the organization (flag, `is_demo`, expiry), re-activate memberships, insert invitations or memberships, or read widget sessions; `anon` has no privileges. |

**Steps**
1. **Owner:** sign up on the preview with **your own** email at `/register`, and confirm it. Supabase's built-in mailer delivers only to project team members, which includes you. Do not create an organization in onboarding. This also live-tests Supabase email sign-up, which is not yet verified.
2. **Owner:** tell Claude the account exists. Do not share the password.
3. **Claude** opens a fresh public sandbox and does **not** share its link. Read-only checks follow: the sandbox has more than 30 minutes left; it has no pending invitation, no widget session, no routable channel connection, and no member other than the visitor and the synthetic staff; and your account exists with a confirmed email and is not a demo visitor. Claude then shows you the filled-in block. Only after you approve it is the block run on the hosted database, once. The Supabase-managed `auth` schema is only read.
4. **Checks after conversion** (Claude, read-only or anonymous):
   - `is_demo = false`; exactly one ACTIVE member, your account, as `OWNER`; every other membership `SUSPENDED`;
   - no `PENDING` invitation, no `widget_sessions` row, no app session for the former visitor or the staff;
   - an anonymous `POST /api/chat/session` and `GET /widget/<slug>` answer **404**;
   - a new public sandbox still reports `provider: mock`.
5. **Optional (owner):** delete the orphaned `visitor-…@demo.clinicflow.example` identity in **Supabase → Authentication → Users**. It has no membership and no session left.

### 3.3 Activation (only after your explicit confirmation)
1. Make sure PR #8 (widget and machine-endpoint guards, merged 2026-12-05) and the showcase-hardening PR are merged and deployed, and that the authorization assessment (§3.1) has been repeated on that exact commit.
2. Per-organization budgets (`docs/commercial-ai-billing.md`): the budget migration `20261207000100_ai_org_budgets` must be applied to the hosted database (separate approval). The showcase also needs a billing period with an allowance, for example $5 for the month. That is a hosted ledger write, also needing separate approval:
   ```bash
   CONFIRM_HOSTED_LEDGER_WRITE=<db host> pnpm ai:budget open --org <showcase id> --usd 5 --start <ISO start> --end <ISO end> --key showcase-<yyyy-mm> --reason "Showcase allowance"
   ```
   Without it, every paid request is refused (`NO_ALLOWANCE`) and conversations go to staff.
3. In Vercel, set `LIVE_AI_ORGANIZATION_IDS=<showcase id>`, keep `OPENAI_DAILY_SPEND_CAP_USD=0.5`, and **Redeploy**.
4. Sign in to the showcase. Then:
   - **AI agent** must show Provider: OpenAI (`gpt-5.4-mini`) and the **AI allowance** card.
   - **Automations → Run due jobs now** re-indexes its knowledge in the OpenAI space.
   - In the channel simulator, ask a price question, book with "YES", and ask the pregnancy question, which must hand over.
5. Run the anonymous checks again (§3.2 step 4); the widget must still answer 404. This ledger query must return 0:
   ```sql
   select count(*) from private.ai_spend_reservations r join organizations o on o.id = r.organization_id where o.is_demo;
   ```

**Switching live AI off:** use any one of these.
- `pnpm ai:budget platform-pause --reason "…"` (immediate, no redeploy; hosted needs `CONFIRM_HOSTED_LEDGER_WRITE`), or pause only the showcase's period with `pnpm ai:budget pause`.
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
Six verification runs on 2026-12-04, each against a freshly imported set of workflows:
- Run 3 used the verifier after the first two review fixes (`56b7903`).
- Run 4 used the verifier after the CLI-tracking fix (`20ffbc2`), on a freshly reset local database.
- Run 5 used the verifier after all Codex review fixes, including the shared shutdown (`e0d05c8`), again on a freshly reset local database.
- The **final run** used the merged code (`52d090d`: this branch with `main`, which now contains the PR #9 indexer fix), with the app rebuilt from it and a freshly reset local database. Its results are in [`screenshots/n8n/results.json`](screenshots/n8n/results.json), and the screenshots below are from it.

| Stage | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | **Final run** |
|---|---|---|---|---|---|---|
| `contract`: n8n stopped, signed calls made directly | 35/35 | 35/35 | 35/35 | 36/36 | 36/36 | **36/36** |
| `n8n`: all 12 workflows published, real triggers | 21/21 | 25/25 | 39/39 | 40/40 | 40/40 | **40/40** |

Compared with run 2, the final run's n8n stage adds:
- 12 per-workflow evidence checks, one per workflow, from n8n's own execution log;
- three cleanup checks: the `n8n start` process group stopped, no CLI process group left running, and no imported workflow left published.

Both stages now record the CLI cleanup check, which is why the contract stage is 36 rather than 35.

**Review fixes (Codex P2 findings on PR #8)**
- **Cleanup on every path.** n8n now runs as its own process group. In `finally`, and also on SIGINT, SIGTERM or SIGHUP, the group is stopped (SIGTERM, then SIGKILL after 45 s) and the script waits until no process of it is left. Every short-lived CLI call (import, publish, `execute`) also runs in its own tracked process group, which cleanup stops too, and once cleanup starts the stage cannot start another CLI call. Every workflow imported by the run is then unpublished, and the stage fails unless all three are confirmed. The CLI tracking, and one shared shutdown awaited by every caller (so a signal during the stage's own shutdown cannot skip it), come from Codex re-review findings. The folder holding the generated WF01 test credential is deleted.
- **Execution evidence.** A workflow counts as verified only if n8n recorded, inside the run window, a successful **finished** execution in an expected mode (schedule trigger, webhook, or CLI for WF06/WF09) that finished within 120 s, which is the job lease. Any failed, crashed, cancelled, unfinished or over-deadline execution fails the workflow, and so does a missing one. WF04 and WF10 are checked explicitly. A stage also fails if a required check never ran because it aborted, and an empty report never passes.
- **Regression tests:** 25 unit tests in `tests/unit/n8n-verify-evidence.test.ts` and `tests/unit/n8n-process.test.ts`. They cover:
  - a missing WF04 or WF10;
  - WF10 failing while WF04 succeeds, which is the case the old check let through;
  - error, crashed, cancelled, unfinished and over-deadline executions;
  - an aborted stage and an empty report;
  - process trees that ignore SIGTERM, and a CLI timeout;
  - a subprocess that outlives the exited leader: the stop loop must keep yielding to timers and signal handlers. This is the Codex re-review finding; before the fix, 0 timer ticks ran during a 600 ms grace period, and afterwards 30 did;
  - a tracked CLI group stopped from outside, as cleanup does on a signal;
  - a second stop while the first is still pending, which must await the same shutdown including its SIGKILL.

  One more test ties the evidence list to the committed workflow directory. It was added after the first final attempt aborted on a mistyped file name: that attempt failed closed and cleaned up as designed.

**Fault injection against the real n8n.** Each fault was run separately; processes were counted by process name (n8n renames itself `n8n start`) and the port was probed.

| Fault | Stage | n8n process group | Imported workflows | Left afterwards |
|---|---|---|---|---|
| Startup deadline 3 s (`N8N_START_TIMEOUT_MS=3000`) | failed | stopped (graceful) | 12 unpublished | 0 processes, port 5678 closed |
| Exception right after n8n is up (`N8N_VERIFY_FAULT=after-start`) | failed | stopped (graceful) | 12 unpublished | 0 processes, port closed |
| SIGINT while waiting for executions (2 n8n processes running) | failed (`interrupted`) | stopped (graceful) | 12 unpublished | 0 processes, port closed |
| Mistyped workflow file name (first final attempt) | failed (12 required checks missing) | stopped | 12 unpublished | 0 processes, port closed |
| Exception right after start, re-run after the stop-loop fix | failed | stopped (graceful) | 12 unpublished | 0 processes, port closed |
| SIGINT during `import:credentials`. A stand-in CLI hangs with a subprocess, and the process state is read from `/proc`. | failed (`interrupted`) | CLI group stopped | none imported yet | Before the CLI-tracking fix, the CLI and its subprocess kept running (state S). After it, both are gone (3 of 3 runs). |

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

**n8n's own execution log (final run, [`screenshots/n8n/n8n-executions.json`](screenshots/n8n/n8n-executions.json))**

| Workflow | How it started | Successful executions | Failed |
|---|---|---|---|
| 01 Incoming message | webhook | 3 | 0 |
| 02, 03, 05, 07, 08, 11, 12 (job executors) | own schedule (every minute) | 7 each | 0 |
| 04 Appointment reminder | own schedule (every 5 min) | 2 | 0 |
| 10 Integration failure recovery | own schedule (every 10 min) | 1 | 0 |
| 06 Lead follow-up (hourly), 09 Daily summary (03:00) | `n8n execute` CLI, once each: their schedules did not fall inside the test window | 1 each | 0 |

No execution failed, crashed or stayed unfinished in n8n (57 executions in total). The counts depend on how many schedule ticks fall inside the run window: run 4 had 6 executions for each job executor, run 5 had 2.

**How the events were produced**
- Through the staff API as the Nova owner: create a lead, confirm, cancel and reschedule appointments, mark a no-show, publish a knowledge document.
- Through the WF01 webhook: the clinical question and "STOP".
- One local fixture: the seed has no past confirmed appointment, and a no-show needs a start time in the past. The script therefore moves one future Nova appointment into the past in the **local** database before marking it a no-show. It refuses to run against a non-local database.

**Finding (pre-existing; fixed by [Yasi19960923/Clinicflow-AI#9](https://github.com/Yasi19960923/Clinicflow-AI/pull/9), merged 2026-12-04 as `793a0df`).** In run 2, two `knowledge_index` jobs for the **same document version** ran concurrently:
- one came from the `knowledge.published` event;
- one came from the scheduler's stale-document re-index scan, triggered by WF04 three seconds later.

The second hit the unique constraint on `knowledge_chunks` (`23505`), was retried with backoff and succeeded on attempt 2. The final index was consistent: one active chunk set, `INDEXED`. This only happens with a concurrent executor; the built-in worker runs jobs sequentially. Run 3 had no overlap: `knowledge_index` succeeded on attempt 1. Run 4 reproduced the collision on this branch, which does not contain the fix. Both jobs started at 12:15:00 UTC; one succeeded, the other failed with `23505` on attempt 1 and succeeded on attempt 2 a minute later. Run 5 had no overlap (`knowledge_index` succeeded on attempt 1), so the race is timing-dependent. The final run, on the merged code, produced a single `knowledge_index` job, which succeeded on attempt 1.

**Forced race on the merged code (real n8n).** Because the overlap is timing-dependent, one more full run on `52d090d` forced it (contract 36/36, n8n 40/40; no process left, port closed, 12 workflows unpublished). When the verifier published its document, three duplicate `knowledge_index` jobs for the same document version were inserted into the **local** database next to the original. n8n WF12 claimed all four in one poll, and they ran concurrently in ClinicFlow, all starting within 6 ms. All four `SUCCEEDED` on attempt 1 with no error. The document ended `INDEXED` with one complete set of active chunks from a single version, and no duplicate chunk keys. Before the fix, the same overlap failed with `23505` (run 4). Evidence: [`screenshots/n8n/knowledge-index-race.json`](screenshots/n8n/knowledge-index-race.json).

The indexer fix is the separate, focused PR #9. It serializes writers under the document row lock, re-reads the document under that lock, and skips re-embedding a current index. It adds 9 integration tests covering concurrent jobs, retries and edits during embedding, 7 of which fail without the fix.

**Notes on the evidence**
- The committed workflows set `saveDataSuccessExecution: "none"`, so n8n does not keep every one-minute poll in its UI. It still writes each execution row (soft-deleted), which the evidence check reads, with pruning disabled for the run. Run 2 and the final run imported copies with successful executions kept (`N8N_SAVE_SUCCESS=1`), only so that n8n's execution list could be photographed. Run 1 used the files unchanged.
- The **Insights** tiles at the top of n8n's overview stayed at 0. They come from n8n's separate insights aggregation, not from the execution list.
- ClinicFlow's badge "n8n: base URL configured (connectivity not verified)" only reflects that `N8N_BASE_URL` is set; it was set for the local screenshot. Its **Failed** and **Dead letter** entries are the deliberate contract-stage failures (`VERIFY_TRANSIENT`, `VERIFY_PERMANENT`, `VERIFY_RELEASE`).

**Screenshots** (final run; local n8n 2.49.9 and local ClinicFlow, synthetic data):
- [`01-n8n-12-workflows-published.png`](screenshots/n8n/01-n8n-12-workflows-published.png): all 12 imported and published.
- [`02-n8n-executions-scheduled.png`](screenshots/n8n/02-n8n-executions-scheduled.png): successful schedule-triggered executions.
- [`03-n8n-wf02-claim-execute.png`](screenshots/n8n/03-n8n-wf02-claim-execute.png): WF02 claimed jobs and executed each in ClinicFlow.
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

**Owner decisions (2026-12-04).**
- n8n stays **local and free**; it is not connected to the preview.
- The production `CRON_SECRET` is **never shared with n8n**.
- No production secret is rotated unnecessarily: neither is rotated now.

**Before any future hosted connection, dedicated and narrowly scoped credentials come first.** Today `INTERNAL_API_SECRET` is one key with tenant-wide reach. Already done in PR #8: `/api/internal/messages` and `/api/internal/events` refuse live-AI organizations (§3.1), so this key can no longer reach the showcase's budget. Still a proposal, needing its own approval:
1. a separate `N8N_EXECUTOR_SECRET`, accepted only by `/api/internal/jobs/*`;
2. an `N8N_ORGANIZATION_IDS` allowlist enforced in `claimJobs` and `/execute`, because a sandbox visitor, who owns their own sandbox, can switch a workflow to n8n;
3. n8n's scheduler-trigger workflows (WF04, WF06, WF09, WF10) **not** imported in a hosted setup: Vercel Cron keeps the scheduler, so `CRON_SECRET` never has to leave Vercel;
4. only then, a new `INTERNAL_API_SECRET` value for n8n, or none at all if WF01 is not used.

Until then, the safest demonstration is the one in §4: local n8n against a local ClinicFlow.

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
Live AI stays **off** until step 7. Nothing below involves purchases by Claude, secret rotation, external messaging or real patient data.

1. **OpenAI project** (§2.4), at platform.openai.com:
   - create the project `clinicflow-preview`;
   - add **$5** of credit with **auto recharge off**;
   - set the project budget ($5, alert at $3) and, if offered, allow only `gpt-5.4-mini` and `text-embedding-3-small`;
   - create the **restricted**, project-owned key `clinicflow-preview-app` (Responses and Embeddings only), and store it in your password manager.
2. **Local live checks** (optional but recommended): enter the key in the secure credential form for host `api.openai.com` that Claude opens in this environment. Claude then runs §2.2 and §2.3 against the **local** synthetic database (under $0.30 in total) and you compare the ledger with **OpenAI → Usage**. Remove the secret from the environment settings afterwards.
3. **Vercel** (§2.5): **`clinicflow-ai` → Settings → Environment Variables**:
   - add `OPENAI_API_KEY`, marked **Sensitive**, scoped to **Production** only;
   - check that `OPENAI_MODEL=gpt-5.4-mini`, `OPENAI_EMBEDDING_MODEL=text-embedding-3-small` and `OPENAI_DAILY_SPEND_CAP_USD=0.5` are set (add any that are missing);
   - **do not** set `LIVE_AI_ORGANIZATION_IDS` yet. Without it, adding the key changes nothing.
   - Never paste the key into chat, a repository, an issue or a commit.
4. **Approve and merge the showcase-hardening PR** at its final commit.
5. **Register your own account** on the preview and confirm the email, without creating an organization, and tell Claude (§3.2).
6. **Approve the conversion run** (§3.2 step 3), after reviewing the filled-in block.
7. **Authorize activation** explicitly, after the repeated authorization assessment and the live checks (§3.3). Only then is `LIVE_AI_ORGANIZATION_IDS` set and the deployment redeployed.
8. **Deferred, by decision:** hosted n8n (dedicated credentials first, §5) and the scheduler-run migration (§6). n8n stays local, free and optional.

## 8. Known limitations
- **Per-clinic AI usage: the two reporting gaps are closed for money** (per-clinic budgets PR, `docs/commercial-ai-billing.md`). Per-clinic cost (AI page, analytics, allowance card, `pnpm ai:budget status`) now reads the ledger and its billing periods, which include both cases below. `ai_usage_events` remains a token **activity** log and still misses them. Original note, kept for history: the authoritative spend ledger (`private.ai_spend_days`, `private.ai_spend_reservations`) records every paid embedding call: the reservation is made before the call and settled in its own transaction. The cap therefore always counts it. The per-clinic usage log (`ai_usage_events`, shown on the clinic's AI page) is written inside the indexing transaction and misses two cases:
  1. a call whose knowledge document was **deleted** while the embedding ran;
  2. a call whose chunk **write failed** and rolled back.
  In both, the clinic's page can under-report the deployment's real spend by one embedding request (a fraction of a cent at `text-embedding-3-small` prices). Compare spend with the ledger or the OpenAI dashboard, never with the per-clinic log. `tests/integration/embedding-spend-ledger.test.ts` (6 cases) checks that the ledger covers every billed call: concurrent duplicate jobs, results discarded after an edit or unpublish, a job that gives up after repeated edits, and both gaps.
- **No standalone security review.** The Codex security review was requested three times on PR #8 and never ran (each request produced a code review). The authorization assessments in §3.1 were done by Claude, not by an independent reviewer, and must be repeated on the deployed commit before activation.
- **The owner can change the showcase directly.** Through the app or the Supabase Data API, an ACTIVE `OWNER` or `ADMIN` may update its organization, which includes `settings.privateShowcase`, `is_demo` and `demo_expires_at`. Only you hold that role after the conversion, so only your own action could reopen the widget or make the organization eligible for sandbox cleanup. Blocking even that would need a database trigger, which means a new migration and your separate approval.
- **The conversion briefly blocks membership and invitation writes for every tenant**, for the few milliseconds it runs (reads are not blocked). It gives up after 5 s rather than wait behind a long transaction; then it changes nothing and can be re-run.
- **Live AI is unverified.** Every live path has been exercised only with a fake provider or the mock (§2.2, §2.3) until the key is configured.
