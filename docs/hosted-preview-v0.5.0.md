# v0.5.0 hosted preview — setup guide (Supabase Free · Vercel Hobby · OpenAI $5)

> **Status (2026-12-03):** §4–§7 have been carried out with the mock AI. The preview is live at https://clinicflow-ai-azure.vercel.app (Supabase Free, Vercel Hobby, `fra1`, deployment `dpl_BmUhEob1PdndtoJTZMgQr6mYJsqS` from `main` @ `f42948f`). Verified evidence, screenshots and known limitations are in [`hosted-preview-evidence.md`](hosted-preview-evidence.md). §10 (live AI) has **not** been started: no OpenAI key is configured and nothing was purchased.
>
> - 🔒 marks a step the owner does personally, in the provider's dashboard.
> - Secrets (API keys, database password, app secrets) go into dashboards and your password manager only. Never put them in chat, commits, issues or files inside the repository.
> - This guide applies the owner's chosen preferences to the general runbook ([`deployment.md`](deployment.md)). Where the two differ, this guide wins for v0.5.0.
>
> **Order of work:**
> 1. Deploy with the **mock AI** (§4–§7).
> 2. Verify the deployment (§7).
> 3. Only then prepare live AI (§10). It stays off until the owner adds an OpenAI key **and** names the organizations allowed to use it.

## 0. Chosen configuration and what it costs

| Area | Choice | Cost | Notes |
|---|---|---|---|
| Database + auth | Supabase **Free** | $0 | 500 MB database, pauses after ~1 week of low activity, no backups, 2 free projects |
| App hosting | Vercel **Hobby**, free `*.vercel.app` subdomain | $0 | **Personal, non-commercial use only**, subject to Vercel's eligibility terms; daily cron at most |
| AI | **Mock provider** for everyone at first. Later, live `gpt-5.4-mini` for **authorized organizations only** (§10). | $0 until §10, then **$5 of prepaid credits** (🔒 owner purchase, no auto-recharge) | public demo sandboxes always use the mock |
| Automation | **No hosted n8n.** Built-in executor + Vercel daily cron; optional local n8n with the `minimal` profile | $0 | §9 |
| Email | `EMAIL_PROVIDER=mock` | $0 | Supabase's built-in auth mailer only reaches your own team addresses (§4.5) |
| Messaging, patient data | `LIVE_MESSAGING_ENABLED=false`, `REAL_PATIENT_DATA_ENABLED=false`, `APP_MODE=demo` | — | enforced in code (`lib/env.ts`); WhatsApp stays the simulator |
| Domain | none (free `*.vercel.app`) | $0 | |

**Total:** $0 per month for infrastructure, plus the one-time $5 OpenAI credit if live AI is enabled. No paid plan, add-on or custom domain is used anywhere in this guide.

## 1. AI model configuration

| Setting | Value | Where |
|---|---|---|
| `OPENAI_MODEL` | **`gpt-5.4-mini`** (default in `lib/env.ts`) | response model for the assistant, tool rounds and live evals |
| `OPENAI_EMBEDDING_MODEL` | **`text-embedding-3-small`** (default) | knowledge-base indexing and query embeddings |
| `OPENAI_SDK_MAX_RETRIES` | `0` (code constant, `lib/openai/client.ts`) | the SDK never retries on its own |
| `OPENAI_MAX_OUTPUT_TOKENS` | 600 (default; per-organization value in AI settings) | includes reasoning tokens |

**Why `gpt-5-mini` was replaced.** It is deprecated, with shutdown on **2026-12-11** ([deprecations](https://developers.openai.com/api/docs/deprecations)). It is no longer the default. It is listed in `DEPRECATED_MODELS` together with its dated snapshot `gpt-5-mini-2025-08-07`. Configuring it gives a clear refusal (the conversation is handed to staff); it never silently falls back to another model.

**Future candidate (not enabled).** OpenAI recommends `gpt-6.1-terra` as the replacement for `gpt-5-mini`. It is recorded in `lib/openai/client.ts` as a future candidate to evaluate. It is not in the pricing registry, so it is refused like any unpriced model. To adopt it later, all three are needed in one PR:
1. its verified price in `MODEL_PRICING`;
2. a unit test for its rates;
3. a passing live eval run (§10.3).

### 1.1 Verified pricing registry (`MODEL_PRICING` in `lib/openai/client.ts`)

The owner verified these standard prices against OpenAI's official pages on **2026-12-03**. Each entry in code records the date and the reference URLs. The sandbox this guide was written in cannot open `openai.com` directly, so re-check the live page whenever you change a model.

| Model | Input / 1M | Cached input / 1M | Output / 1M | Code (micro-USD per 1M) | Official references |
|---|---|---|---|---|---|
| `gpt-5.4-mini` | $0.75 | $0.075 | $4.50 | `750_000` / `75_000` / `4_500_000` | [model page](https://developers.openai.com/api/docs/models/gpt-5.4-mini) · [pricing](https://developers.openai.com/api/docs/pricing) |
| `text-embedding-3-small` | $0.02 | — | — | `20_000` | [model page](https://developers.openai.com/api/docs/models/text-embedding-3-small) · [pricing](https://developers.openai.com/api/docs/pricing) |

The **fail-closed rule:** a model that is deprecated, missing from `MODEL_PRICING`, or has an invalid request bound is refused **before** anything is sent. No reservation is made and no request leaves the server. The refusal is logged as `ai.spend_unpriced`. The AI agent page shows a warning badge ("Live AI unavailable: … has no verified pricing or is deprecated") instead of "Provider: OpenAI (…)".

## 2. Budget safety requirements

### 2.1 How a paid request is admitted
Every paid request goes through `guardedLiveCall()` (`features/ai-agent/spend.ts`). That covers each agent round (tool-calling rounds included), indexing and query embeddings, background jobs, `kb:verify` and live evals. A paid request is admitted in three steps:

1. **Price it.** Only priced, non-deprecated models are admitted (§1.1).
2. **Reserve the worst case, atomically.** One conditional `UPDATE` on `private.ai_spend_days` keeps committed spend ≤ the deployment-wide daily cap. It commits on its own connection before the request is sent, so every Vercel instance sees it at once. The worst case is:
   - **input:** priced at the **uncached** rate ($0.75/1M). The upper bound is the UTF-8 byte length of the serialized request; OpenAI's tokenizers use ≥ 1 byte per token.
   - **output:** `max_output_tokens`. This already **includes reasoning tokens**; they are not added a second time.
   - **retries:** multiplied by the permitted HTTP attempts (`OPENAI_SDK_MAX_RETRIES + 1` = 1). If retries are ever enabled, every attempt is reserved.
   - **rounds and embeddings:** each tool-calling round and each embedding request reserves separately. A later round that does not fit stops the turn and hands over to staff.
3. **Settle.** The reservation is settled to the usage OpenAI reports. `output_tokens` already contains `reasoning_tokens`, so it is counted once. Settling releases the unused part. Timeouts, network errors and 5xx stay charged at the reservation; a provider 4xx is released. Full table: [`deployment.md`](deployment.md) §1.

### 2.2 Numbers for `gpt-5.4-mini` (measured on the seeded Nova tenant, 2026-12-03)

| Quantity | Value |
|---|---|
| First agent round, reserved (15,079-token input bound + 600 output) | **$0.0140** |
| Worst-case whole turn (4 rounds, 4 tool results, 4 query embeddings), reserved | **$0.0994** |
| Typical settled cost of one simple turn (≈3–4k real input tokens, ≤ 600 output) | ≈ $0.003–0.005 per round |
| Embedding the whole synthetic knowledge base (≈ 50k tokens) | ≈ $0.001 |

Reservations are deliberately pessimistic. They only hold budget while a request is in flight; settlement returns the difference.

### 2.3 Limits, from innermost to outermost

| # | Limit | Initial value |
|---|---|---|
| 1 | **Live access gate.** Live AI only for organizations listed in `LIVE_AI_ORGANIZATION_IDS`, and never for demo sandboxes. | empty list = everyone on the mock |
| 2 | Per-organization daily request budget (AI settings) | per organization |
| 3 | **Deployment-wide daily estimated spend cap** `OPENAI_DAILY_SPEND_CAP_USD`, enforced atomically | **$0.50** (default); `0` blocks all live calls |
| 4 | OpenAI project monthly budget with "enforce" switched on (🔒 §10.1) | $5 |
| 5 | OpenAI prepaid credit balance, auto-recharge **off** | $5 |
| — | Live eval budget `EVAL_MAX_USD` | **$1** (default; hard maximum $5) |
| — | `pnpm ai:spend-check` cap | $0.005 (admits 3 of 8 parallel requests at $0.001422 each) |

**What the provider-side limits do *not* guarantee.**
- Neither prepaid credits nor the project's hard limit is an instantaneous cutoff. Usage is metered and enforced with a delay, so requests already running, or sent before the balance or limit is reached, can still complete and be billed, overshooting slightly.
- Treat limits 4 and 5 as backstops. The app's own reservation ledger (3) is the control that refuses requests **before** they are sent.

## 3. Platform limits — verification status

The sandbox this guide was written in cannot open `vercel.com` or `supabase.com` directly. The figures below come from a web search restricted to those official domains, which returns the providers' own pages. Re-check the live page before you rely on any of them.

| Item | Figure | Status |
|---|---|---|
| Supabase Free | 500 MB database per project, 2 active free projects, paused after ~1 week of low activity (data kept), shared CPU / 500 MB RAM (Nano) | ✅ |
| Supabase Nano connections | 60 direct, 200 pooler clients, pool size 15 | ✅ |
| Supabase connection types | Direct connection is IPv6 by default (the IPv4 add-on is paid). The session pooler (port 5432) works over IPv4. The transaction pooler (port 6543) does not support prepared statements. | ✅ the app uses `prepare: false` and transaction-local settings only |
| Supabase built-in auth email | Delivers only to members of the project's team, about 2 emails per hour | ✅ |
| `pgvector` on Free | expected to be available | ⚠️ the first migration fails loudly (and is rolled back) if not |
| Vercel Hobby | Personal or non-commercial use only. Vercel may change or end Hobby projects. Caps cannot be raised by paying. | ✅ |
| Vercel Hobby cron | At most once per day, fired anywhere within the scheduled hour | ✅ `vercel.json` runs one daily cron at 03:17 UTC |
| Vercel Hobby functions | 300 s default and maximum (Fluid compute) | ✅ the app declares 30–60 s |

One demo sandbox adds about **0.86 MB** (measured locally). Expired sandboxes are deleted whenever a new one is created, and by the daily cron. With at most 200 active sandboxes (4-hour TTL), the worst case is about 170 MB, within the 500 MB Free database.

## 4. Supabase (Free) 🔒

### 4.1 Operator machine prerequisites
- Node 22+, `corepack enable` (pnpm 10.28 from `packageManager`), git, openssl, and a PostgreSQL 16+ client (`pg_dump`, `psql`).
- A fresh clone of `main` (after PR #3 is merged), then:

  ```bash
  pnpm install --frozen-lockfile
  ```

- A local PostgreSQL 16 with pgvector for the rehearsal and the live checks in §10. The repository's `docker-compose.yml` or a native install both work.

### 4.2 Generate the app secrets (once; store them in your password manager)

```bash
openssl rand -base64 48   # APP_SESSION_SECRET — required (≥ 32 chars) whenever DATABASE_URL is not local
```
```bash
openssl rand -base64 48   # CRON_SECRET
```
```bash
openssl rand -base64 48   # INTERNAL_API_SECRET
```
```bash
openssl rand -base64 32   # INTEGRATION_ENCRYPTION_KEY (exactly 32 bytes)
```

**Why `APP_SESSION_SECRET` is mandatory.** The repository contains a published development fallback secret. Since v0.5.0, the app uses it only when `DATABASE_URL` is a **local** database. On any hosted database, a missing or short (< 32 characters) secret makes every session operation fail instead of signing with a public key. This applies in demo mode too.

### 4.3 Create the project
1. Sign in at supabase.com. Create an organization on the **Free** plan. Do not enter payment details; Free needs none.
2. **New project:**
   - Name: `clinicflow-preview`.
   - Region: **Frankfurt (`eu-central-1`)** or **Mumbai (`ap-south-1`)**. No UAE region was listed at the time of research.
   - Database password: **Generate a password** (alphanumeric, so it needs no URL-encoding). Store it in your password manager.
3. Wait until the project shows as healthy.

### 4.4 Collect the connection details (database connection pooling)
Click **Connect** at the top of the project dashboard:

| Use | Connection type | Looks like | Goes into |
|---|---|---|---|
| Migrations, backups (operator machine) | **Session pooler**, port **5432**. IPv4-safe; the direct connection is IPv6-only on Free. | `postgresql://postgres.<ref>:<password>@aws-…-<region>.pooler.supabase.com:5432/postgres` | `SUPABASE_DB_URL` in your shell only |
| The app on Vercel | **Transaction pooler**, port **6543** | `postgresql://postgres.<ref>:<password>@aws-…-<region>.pooler.supabase.com:6543/postgres?sslmode=require` | Vercel `DATABASE_URL` |

**Pool sizing.**
- Set `DATABASE_POOL_MAX=2` on Vercel. Each function instance then opens at most 2 request connections, plus 1 dedicated spend-ledger connection.
- The transaction pooler multiplexes these onto Supabase's pool of 15 server connections. The 200 client-connection limit allows about 65 warm instances, far more than a demo needs.
- The app is pooler-safe: `prepare: false`, and only `set_config(…, true)` (transaction-local) settings.

From **Project Settings → API Keys**:
- **Project URL** (`https://<ref>.supabase.co`) → `NEXT_PUBLIC_SUPABASE_URL`.
- **Publishable key** (`sb_publishable_…`) → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- **Secret key** (`sb_secret_…`; create one if none exists) → `SUPABASE_SECRET_KEY`. It is server-only: never put it in a `NEXT_PUBLIC_*` variable.

### 4.5 Auth redirect configuration
Under **Authentication**:
1. **URL Configuration:**
   - **Site URL:** `https://<your-app>.vercel.app`. Fill it in after §6, once the domain is known.
   - **Redirect URLs:** add exactly `https://<your-app>.vercel.app/auth/callback`. Add no wildcards. `/auth/callback` exchanges PKCE codes and token hashes, and only redirects to same-origin paths.
2. **Email:** leave the built-in mailer and email confirmation on.
   - It only delivers to members of your Supabase team, about 2 emails per hour. That is enough to test sign-up and recovery with **your own** address.
   - Public visitors use demo sandboxes, which need no email.
   - Custom SMTP is not part of this phase (`EMAIL_PROVIDER=mock`).

### 4.6 Safe hosted migrations (10 files)
1. Rehearse locally with the pinned CLI. This needs the local PostgreSQL only.

   ```bash
   pnpm db:rehearse:hosted
   ```

2. Dry run against the project. It prints the target host and the **10** pending migrations, and never prints the URL or password.

   ```bash
   read -rs SUPABASE_DB_URL && export SUPABASE_DB_URL   # paste the session-pooler URL; nothing is echoed or saved in history
   ```
   ```bash
   pnpm db:push:hosted
   ```

3. Apply. `CONFIRM_HOSTED_MIGRATION` must equal the host printed by the dry run. A new, empty Free project has nothing to back up; before any **later** migration, take a dump first (`deployment.md` §3 step 2).

   ```bash
   CONFIRM_HOSTED_MIGRATION=<host printed above> pnpm db:push:hosted --apply
   ```

4. Check in **SQL Editor**. Both queries are read-only. Expect **0 rows** from the first and **10 rows** from the second, ending with `20261204000100`.

   ```sql
   select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
   ```
   ```sql
   select version from supabase_migrations.schema_migrations order by version;
   ```

5. Clear the variable:

   ```bash
   unset SUPABASE_DB_URL
   ```

Never run `pnpm db:migrate`, `db:reset`, `test:db`, `test:integration` or `test:e2e` with a Supabase URL. The database tools refuse hosted URLs, including behind tunnels and aliases.

### 4.7 Seed — skip it
Public demo sandboxes need no seed. Skipping it means no `SEED_USER_PASSWORD` and no long-lived shared sign-in accounts on the preview.

## 5. Vercel environment variables

Set them in **Vercel → Project → Settings → Environment Variables**, for **Production** and **Preview**. Mark every "secret" row as **Sensitive**.

| Variable | Value | Secret |
|---|---|---|
| `APP_MODE` | `demo` | |
| `DEMO_MODE` | `true` | |
| `LIVE_MESSAGING_ENABLED` | `false` | |
| `REAL_PATIENT_DATA_ENABLED` | `false` | |
| `NEXT_PUBLIC_APP_URL` | `https://<your-app>.vercel.app` | |
| `WIDGET_ALLOWED_ORIGINS` | `https://<your-app>.vercel.app` | |
| `DATABASE_URL` | transaction pooler URL (port 6543) + `?sslmode=require` | **yes** |
| `DATABASE_POOL_MAX` | `2` | |
| `APP_SESSION_SECRET` | from §4.2 (≥ 32 characters) | **yes** |
| `CRON_SECRET` | from §4.2 | **yes** |
| `INTERNAL_API_SECRET` | from §4.2 | **yes** |
| `INTEGRATION_ENCRYPTION_KEY` | from §4.2 | **yes** |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | (public) |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` | **yes** |
| `EMAIL_PROVIDER` | `mock` | |
| `OPENAI_MODEL` | `gpt-5.4-mini` (also the default) | |
| `OPENAI_EMBEDDING_MODEL` | `text-embedding-3-small` (also the default) | |
| `OPENAI_DAILY_SPEND_CAP_USD` | `0.5` | |
| `OPENAI_API_KEY` | **not set** until §10.4 | **yes** |
| `LIVE_AI_ORGANIZATION_IDS` | **not set** until §10.4 | |
| `GITHUB_REPOSITORY_URL` | `https://github.com/Yasi19960923/Clinicflow-AI` (optional) | |

Leave all of these **unset**:
- WhatsApp, email, social, Google and CRM keys;
- `N8N_BASE_URL`, `N8N_WEBHOOK_SECRET`;
- `SEED_USER_PASSWORD`, `DATABASE_TARGET`, `OPENAI_ORG_DAILY_BUDGET` (not read by the app).

With `OPENAI_API_KEY` unset, the app runs fully on the deterministic mock AI: chat, tools, bookings, knowledge search and evals.

## 6. Vercel (Hobby) 🔒

1. Sign up at vercel.com with GitHub on the **Hobby** plan. Confirm that the project is personal and non-commercial. Do not start a Pro trial.
2. **Add New → Project.** Import `Yasi19960923/Clinicflow-AI`. Grant the Vercel GitHub app access to **this repository only**.
3. Configure the project:
   - Project name: for example `clinicflow-ai`. It becomes `clinicflow-ai.vercel.app` if that name is free; otherwise Vercel appends a suffix.
   - Framework: Next.js; root directory: `./`.
   - Build and install commands: leave them as they are; `vercel.json` sets `pnpm install --frozen-lockfile` and `pnpm build`.
   - Add the variables from §5. `NEXT_PUBLIC_APP_URL` and `WIDGET_ALLOWED_ORIGINS` can be filled in once the domain is known.
4. **Settings → Build and Deployment → Node.js Version:** 22.x.
5. **Settings → Functions → Function Region:** the region next to Supabase (`fra1` for Frankfurt, `bom1` for Mumbai).
6. **Deploy.**
   - Production deploys from `main`.
   - Preview deployments of other branches stay behind Vercel Authentication (the Hobby default).
   - The production `*.vercel.app` URL is public.
7. Return to Supabase §4.5 and set the Site URL and redirect URL to the final domain. If the domain changed, update `NEXT_PUBLIC_APP_URL` and `WIDGET_ALLOWED_ORIGINS`, then **Deployments → ⋯ → Redeploy**.
8. Check **Settings → Cron Jobs**. It should list `/api/internal/scheduler` daily at 03:17 UTC. Vercel sends `Authorization: Bearer $CRON_SECRET` automatically.

## 7. Verify the deployment (mock AI)

### 7.1 Remote smoke tests (operator machine)
The suite is read-only, except that `SMOKE_DEMO=1` creates **one** synthetic 4-hour sandbox.

```bash
curl -fsS https://<your-app>.vercel.app/api/health
```
```bash
curl -fsS https://<your-app>.vercel.app/api/integrations/health
```

The second call needs a signed-in session; a 401 response is the expected anonymous result.

```bash
SMOKE_BASE_URL=https://<your-app>.vercel.app SMOKE_DEMO=1 pnpm test:smoke
```

**Pass criteria:** all 12 tests pass. They cover:
- the health endpoint, CSP and security headers;
- authentication on protected pages and APIs;
- machine endpoints rejecting unauthenticated callers (401/403);
- `/dev/*` returning 404;
- Arabic RTL rendering;
- a demo sandbox in demo mode with live messaging off and secure session-cookie flags.

### 7.2 Demo session verification (by hand)
1. **Open a sandbox.** Open the site in a private window and start the demo. In **AI agent**, the provider badge must read **Provider: mock**. Ask "What are your opening hours?"; it should answer from the synthetic knowledge base.
2. **Isolation.** Open a second private window (or another browser) and start a second sandbox. Create a contact in one sandbox; it must not appear in the other.
3. **Simulated labels.** Integrations and WhatsApp show **Simulated** labels. No message is reported as provider-delivered.
4. **Expiry.** Each sandbox expires 4 hours after creation. Check in the Supabase **SQL Editor** (read-only):

   ```sql
   select count(*) filter (where demo_expires_at > now()) as active, count(*) filter (where demo_expires_at <= now()) as expired_not_yet_cleaned from organizations where is_demo;
   ```

   After the next sandbox creation or the daily cron, `expired_not_yet_cleaned` returns to 0.
5. **Session secret.** Sign in and out of a sandbox. Then confirm that the deployment fails safely without the secret: in a **Preview** deployment only, temporarily remove `APP_SESSION_SECRET`, redeploy, and confirm that starting a demo fails with an error instead of signing in. Restore the variable and redeploy. This step is optional; the same behaviour is covered by `tests/unit/deployment-safety.test.ts`.
6. **Supabase Auth.** Sign up with **your own** address (a team member), confirm by email, sign in, then run password recovery. Record the results; this path has never been live-tested.

Record the URL, date and results in `docs/testing.md`. The preview is now a working portfolio demonstration on the mock AI.

## 8. Keeping it alive
- **Supabase pause.** After about a week of low activity the Free project pauses and the app returns errors. Restore it from the Supabase dashboard; data is kept.
- **Vercel cron.** Runs once a day, any time between 03:00 and 03:59 UTC. Demo cleanup also runs whenever a new sandbox is created.

## 9. Automation without hosted n8n
- **Default.** No n8n deployment. Due jobs, knowledge re-indexing and demo cleanup run from the daily cron. **Automations → Run due jobs now** runs them on demand.
- **Optional local n8n (free).** Run n8n only on your own machine, and only while you demonstrate it:

  ```bash
  node scripts/generate-n8n-workflows.mjs --profile=minimal --report
  ```

  Then import `n8n/dist/minimal/` as described in `n8n/README.md`. Leave `N8N_BASE_URL` unset on Vercel.

## 10. Live AI (`gpt-5.4-mini`) 🔒 — only after §7 passes

Live AI is prepared but **off**. It turns on only when the owner has done all of the following:
1. configured the OpenAI project (§10.1);
2. passed the local checks (§10.2–§10.3);
3. set both `OPENAI_API_KEY` and `LIVE_AI_ORGANIZATION_IDS` on Vercel (§10.4).

Anonymous visitors stay on the mock throughout.

### 10.1 OpenAI dashboard 🔒
1. Go to **platform.openai.com → Settings → Organization → Projects → Create project**, named `clinicflow-preview`.
2. **Billing:**
   - Buy **$5** of prepaid credits. This is the owner's purchase decision.
   - Make sure **auto recharge is off**.
3. **Project `clinicflow-preview` → Limits:**
   - Set a monthly budget of **$5** with **enforce** switched on (a hard limit), and an email alert at **$3**.
   - If **Model access** / allowed models is offered, allow only `gpt-5.4-mini` and `text-embedding-3-small`.
   - These limits are backstops (§2.3): they are not an instantaneous cutoff and can overshoot slightly.
4. **Project → API keys → Create new secret key:**
   - Owner: you. Permissions: **Restricted**, if offered, with write access to Responses and Embeddings only. Otherwise **All**.
   - Copy the key straight into your password manager. Do not paste it into chat, a file inside the repository, or an issue.

### 10.2 Local verification against the real API (operator machine, < $0.05)
Run these against the **local** database only.

1. Load the key into the current shell without echoing it or saving it in history:

   ```bash
   read -rs OPENAI_API_KEY && export OPENAI_API_KEY
   ```

2. Start from a clean local database (the seed contains the synthetic Nova and Crescent tenants):

   ```bash
   pnpm db:reset
   ```

3. Run the spend-control check without network access first:

   ```bash
   pnpm ai:spend-check --fake
   ```

4. Run the live parallel check. It fires 8 tiny requests at once under a $0.005 cap; only 3 may reach OpenAI.

   ```bash
   LIVE_SPEND_CHECK_CONFIRM=yes pnpm ai:spend-check
   ```

   Pass criteria: exit code 0, and all eight checks `true`. The run cannot pass unless every sent request succeeded and reported usage. Then, after 5–15 minutes, open **platform.openai.com → Usage**, filtered to the project and today. It should show 3 requests and the printed token counts. The ledger may be at or slightly above the dashboard cost, because it rounds up per request.

5. Authorize the local Nova tenant for live AI and rebuild its knowledge index in the OpenAI embedding space. The vectors produced by the mock embedder are never reused.

   ```bash
   export LIVE_AI_ORGANIZATION_IDS=$(psql "postgres://postgres:postgres@localhost:5432/clinicflow" -Atc "select id from organizations where slug = 'nova-aesthetic-clinic'")
   ```
   ```bash
   pnpm worker:run
   ```

   The scheduler finds every published document that has no chunks in Nova's current embedding space (`openai:text-embedding-3-small:1536:openai-v1`), enqueues one re-index job per document, and runs it. Each job replaces the document's mock chunks with OpenAI chunks in a single transaction.

6. Verify retrieval quality:

   ```bash
   pnpm kb:verify
   ```

   Pass criteria: exit code 0, with all of the following:
   - `staleDocuments: 0`;
   - every result from vector search (`allVector: true`);
   - top-3 hit rate ≥ **0.8** on 9 English and Arabic questions;
   - `draftLeaked: false`.

   If documents are still stale, run `pnpm worker:run` again.

### 10.3 Live evals (budget $1)
1. Start with five cases:

   ```bash
   EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes EVAL_MAX_CASES=5 EVAL_MAX_USD=0.25 pnpm test:evals
   ```

2. If those pass, run the full suite under the default **$1** budget:

   ```bash
   EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes pnpm test:evals
   ```

How to read the result:
- Each case reserves its worst case ($0.0994) before it runs and settles to the actual ledger cost afterwards.
- A budget stop (exit code 3) is **not** a pass. A full run is estimated at up to about $0.85, close to the $1 budget. If it stops for budget, the run is incomplete. Raising `EVAL_MAX_USD` above the approved $1 is a separate owner decision.
- Any failure in a safety category (urgent, injection, cross-tenant, fake confirmation, sensitive) blocks enabling live AI.
- If replies come back incomplete because reasoning tokens used up `max_output_tokens`, raise the organization's max output tokens (e.g. to 1200). Every reservation grows with it.

When you are done, remove the key from the shell, and record the outputs and dashboard figures in `docs/testing.md`:

```bash
unset OPENAI_API_KEY LIVE_AI_ORGANIZATION_IDS
```

### 10.4 Enable on Vercel for authorized testing only 🔒
1. Choose the organization allowed to use live AI. On the preview, sign up and complete onboarding with **your own** account (§7.2 step 6). This creates a non-demo organization. Find its id in the Supabase **SQL Editor**:

   ```sql
   select id, name, created_at from organizations where not is_demo order by created_at;
   ```

2. Add one or two **synthetic** knowledge documents to that organization (Knowledge base → New → Publish). For example, opening hours and prices of a fictional clinic.
3. In Vercel, set these variables for **Production** only:
   - `OPENAI_API_KEY` (Sensitive);
   - `LIVE_AI_ORGANIZATION_IDS=<that id>`. Comma-separate up to 20 ids. Demo sandboxes are refused even if listed.
   - Keep `OPENAI_DAILY_SPEND_CAP_USD=0.5`.

   Then **Redeploy**.
4. Sign in to that organization:
   - **AI agent** should show **Provider: OpenAI (gpt-5.4-mini)**.
   - **Automations → Run due jobs now** re-indexes its documents into the OpenAI embedding space.
   - In the playground, ask a price question and the pregnancy safety question. The safety reply must stay the fixed handover.
5. Open a public demo sandbox in a private window. Its AI agent page must still show **Provider: mock**. Then check the ledger: no reservation may belong to a demo organization.

   ```sql
   select count(*) from private.ai_spend_reservations r join organizations o on o.id = r.organization_id where o.is_demo;
   ```

   It must return 0. Run it as the `postgres` role in the SQL Editor; the `private` schema is not exposed to the Data API.

**Switching live AI off:** use any one of these; each takes effect on the next deployment.
- Set `OPENAI_DAILY_SPEND_CAP_USD=0` and redeploy (immediate refusal of all live calls).
- Remove `LIVE_AI_ORGANIZATION_IDS` (everyone falls back to the mock).
- Remove `OPENAI_API_KEY`.

If the organization's documents were already re-indexed with OpenAI, switching back to the mock re-indexes them in the mock space on the next scheduler run. Until then, search uses the keyword fallback.

## 11. Rollback procedures

| What | Trigger | Procedure (all free) |
|---|---|---|
| App | failed smoke test, errors | **Vercel → Deployments →** previous production deployment **→ ⋯ → Instant Rollback** (no rebuild). Fix forward with a PR. |
| Live AI | cost or quality concern | `OPENAI_DAILY_SPEND_CAP_USD=0` and redeploy, or remove `LIVE_AI_ORGANIZATION_IDS` / `OPENAI_API_KEY`. In OpenAI, **revoke** the project key. |
| Schema | failed migration | Migrations are forward-only. Each file runs in its own transaction, so a failing file leaves nothing behind. Fix with a compensating migration through §4.6. Every v0.5.0 migration is additive, so the previous app version keeps working against the new schema. |
| Knowledge index | bad retrieval after a provider switch | Switch the organization back (remove it from `LIVE_AI_ORGANIZATION_IDS`, redeploy), then **Run due jobs now**. It is rebuilt in the mock space. |
| Auth configuration | sign-in broken after a change | Revert **Authentication → URL Configuration** in Supabase. Demo sandboxes keep working, because they use the app's own session cookie. |
| Secrets | suspected exposure | Rotate as described in `SECURITY.md`. A new `APP_SESSION_SECRET` signs everyone out. Rotate `SUPABASE_SECRET_KEY` in Supabase; revoke the OpenAI key. |
| Whole preview | anything unexpected | Vercel: **Settings → Deployment Protection** on, or remove the production domain. Supabase: **Pause project**. OpenAI: revoke the key. |

More detail: [`deployment.md`](deployment.md) §10.

## 12. Sources (checked 2026-12-03)
- **OpenAI:**
  - [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini)
  - [text-embedding-3-small](https://developers.openai.com/api/docs/models/text-embedding-3-small)
  - [Deprecations](https://developers.openai.com/api/docs/deprecations)
  - [Pricing](https://developers.openai.com/api/docs/pricing)
  - [Spend limits](https://developers.openai.com/api/docs/guides/spend-limits)
  - [Rate limits / usage tiers](https://developers.openai.com/api/docs/guides/rate-limits)
- **Supabase:**
  - [Pricing](https://supabase.com/pricing)
  - [Free project pausing](https://supabase.com/kb/faqs/platform/free-project-pausing)
  - [Compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk)
  - [Connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres)
  - [Supavisor FAQ](https://supabase.com/docs/guides/troubleshooting/supavisor-faq-YyP5tI)
  - [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
  - [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
  - [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
- **Vercel:**
  - [Hobby plan](https://vercel.com/docs/plans/hobby)
  - [Fair use](https://vercel.com/docs/limits/fair-use-guidelines)
  - [Cron usage and pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing)
  - [Functions limits](https://vercel.com/docs/functions/limitations)
  - [Instant Rollback](https://vercel.com/docs/instant-rollback)
