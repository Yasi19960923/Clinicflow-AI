# v0.5.0 hosted preview — setup guide (Supabase Free · Vercel Hobby · OpenAI $5)

> **Status:** prepared on 2026-12-03 after v0.4.0 was merged to `main` (merge commit `499a3ad`, post-merge CI green). **Nothing has been provisioned.** No account was created, nothing was purchased and no credential was requested. Each step marked 🔒 is done by the owner personally, in the provider's dashboard. Secrets go into dashboards only, never into chat, commits or issues.
>
> This guide applies the owner's chosen preferences to the general runbook ([`deployment.md`](deployment.md)). Where the two differ, this guide wins for v0.5.0.

## 0. Chosen configuration and what it costs

| Area | Choice | Cost | Notes |
|---|---|---|---|
| Database + auth | Supabase **Free** | $0 | 500 MB database, pauses after ~1 week of low activity, no backups, 2 free projects |
| App hosting | Vercel **Hobby**, free `*.vercel.app` subdomain | $0 | **Personal, non-commercial use only**; daily cron at most |
| AI | **Mock provider first**; live OpenAI only after §8 | $0 until §8, then **$5 of prepaid credits** (🔒 owner purchase) | the model decision in §8.1 is required first |
| Automation | **No hosted n8n.** Built-in executor + Vercel daily cron; optional local n8n with the `minimal` profile | $0 | §7 |
| Email | `EMAIL_PROVIDER=mock` | $0 | Supabase's built-in auth mailer only reaches your own team addresses (§2.5) |
| Messaging, patient data | `LIVE_MESSAGING_ENABLED=false`, `REAL_PATIENT_DATA_ENABLED=false`, `APP_MODE=demo` | — | enforced in code (`lib/env.ts`) |

**Total:** $0 per month for infrastructure, plus the one-time $5 OpenAI credit if live AI is enabled. No paid plan or add-on is used anywhere in this guide.

## 1. Pricing and platform limits — verification status

The sandbox this guide was written in cannot open `openai.com`, `vercel.com` or `supabase.com` directly. The figures below come from a web search restricted to those official domains, which returns the providers' own pages. **Re-check each one on the live page before you rely on it.** A ✅ means an official page agreed. A ⚠️ means the figure is second-hand or partly contradicted.

| Item | Figure | Source | Status |
|---|---|---|---|
| `gpt-5-mini` price | $0.25 / 1M input, $0.025 cached, $2.00 / 1M output | OpenAI model page and GPT-5 developer launch post | ✅ matches `PRICING_ASSUMPTIONS` in `lib/openai/client.ts` |
| **`gpt-5-mini` lifecycle** | **Deprecated. Shutdown on 2026-12-11.** | OpenAI deprecations page; OpenAI support reply in the developer forum | ✅ **8 days after this guide.** The recommended replacement differs between sources (`gpt-6.1-terra` vs `gpt-5.6-terra`). See §8.1 |
| `gpt-5.4-mini` price | $0.75 / 1M input, $0.075 cached, $4.50 / 1M output | OpenAI model page and launch post | ✅ no deprecation label seen. **Not** in `PRICING_ASSUMPTIONS` yet |
| `text-embedding-3-small` price | $0.02 / 1M tokens | third-party summaries only | ⚠️ matches the assumption; confirm on OpenAI's pricing page |
| OpenAI spend limits | Organization and project monthly limits. A **hard limit** must be switched on ("enforce"); it then returns HTTP 429 (`project_spend_limit_exceeded`) and may overshoot slightly. Alerts only notify. | OpenAI spend-limits guide and help center | ✅. Older forum reports say project limits were not enforced; treat the hard limit as a second line of defence only |
| OpenAI prepaid credits | Exhausted credit returns `credit_balance_exhausted`. A $5 purchase moves the account to usage tier 1. | OpenAI rate-limits guide | ✅. Minimum purchase amount not confirmed |
| Supabase Free | 500 MB database per project, 2 active free projects, paused after ~1 week of low activity (data kept; emails before and after), shared CPU / 500 MB RAM (Nano) | supabase.com pricing, billing docs and FAQ | ✅ |
| Supabase Nano connections | 60 direct, 200 pooler clients, pool size 15 | Supabase compute docs | ✅ |
| Supabase connections | Direct connection is IPv6 by default; the IPv4 add-on is Pro and above only. The session pooler (port 5432) works over IPv4. The transaction pooler (port 6543) does not support prepared statements. | Supabase connection docs and IPv4/IPv6 KB | ✅. The app already uses `prepare: false` and transaction-local settings only |
| Supabase built-in auth email | Delivers **only to addresses in the project's team**, about **2 emails per hour**; custom SMTP lifts both | Supabase auth SMTP and rate-limit docs | ✅ |
| `pgvector` on Free | — | inconclusive | ⚠️ expected to be available; the migration fails loudly (and is rolled back) if not |
| Vercel Hobby | Personal or non-commercial use only. Vercel may change, end or shut down Hobby projects without notice. Usage caps cannot be raised by paying. | Vercel terms, pricing and fair-use pages | ✅ |
| Vercel Hobby cron | At most **once per day**, fired anywhere within the scheduled hour | Vercel cron usage docs | ✅ `vercel.json` uses one daily cron at 03:17 UTC |
| Vercel Hobby functions | 300 s default and maximum (Fluid compute, the default for new projects) | Vercel functions limits | ✅ the app declares 30–60 s |
| Vercel Hobby usage | about 100 GB transfer and 1M invocations per month (typical ranges); 100 deployments per day | Vercel fair-use guidelines and limits page | ✅ |

**Practical consequences:**
- A public portfolio demo with no revenue is the textbook Hobby case. If the demo is ever used to sell a service, Hobby no longer applies.
- `gpt-5-mini` cannot be the long-term live model. §8.1 is a decision to make before any key is added.
- Public visitors cannot sign up by email on Supabase's built-in mailer. They don't need to: the **demo sandbox** button creates an isolated workspace without email.
- Measured locally on 2026-12-03, one demo sandbox adds about **0.86 MB**. Expired sandboxes are deleted on every new sandbox creation and by the daily cron. With at most 200 active sandboxes (4-hour TTL), the worst case is about 170 MB, within the 500 MB Free database.

## 2. Supabase (Free) 🔒

### 2.1 Operator machine prerequisites
- Node 22+, `corepack enable` (pnpm 10.28 from `packageManager`), git, openssl, and a PostgreSQL 16+ client (`pg_dump`, `psql`).
- A fresh clone of `main`, then:

  ```bash
  pnpm install --frozen-lockfile
  ```

- A local PostgreSQL 16 with pgvector for the rehearsal and the live spend check (§8). The repository's `docker-compose.yml` or a native install both work.

### 2.2 Generate the app secrets (once; store them in a password manager)

```bash
openssl rand -base64 48   # APP_SESSION_SECRET (≥ 32 chars; required on a hosted DB since v0.5.0)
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

### 2.3 Create the project
1. Sign in at supabase.com and create an organization on the **Free** plan. Do not enter payment details; Free needs none.
2. Create a project:
   - Name: `clinicflow-preview`.
   - Region: **Frankfurt (`eu-central-1`)** or **Mumbai (`ap-south-1`)**. No UAE region was listed at the time of research.
   - Database password: use **Generate a password**, which is alphanumeric and needs no URL-encoding. Store it.
3. Wait until the project is healthy.

### 2.4 Collect the connection details
From **Connect** at the top of the project dashboard:

| Use | Connection type | Looks like | Goes into |
|---|---|---|---|
| Migrations, backups, optional seed (operator machine) | **Session pooler**, port **5432**. IPv4-safe; the direct connection is IPv6-only on Free. | `postgresql://postgres.<ref>:<password>@aws-…-<region>.pooler.supabase.com:5432/postgres` | `SUPABASE_DB_URL` in your shell only |
| The app on Vercel | **Transaction pooler**, port **6543** | `postgresql://postgres.<ref>:<password>@aws-…-<region>.pooler.supabase.com:6543/postgres` + `?sslmode=require` | Vercel `DATABASE_URL` |

From **Project Settings → API Keys**:
- **Project URL** (`https://<ref>.supabase.co`) goes into `NEXT_PUBLIC_SUPABASE_URL`.
- **Publishable key** (`sb_publishable_…`) goes into `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- **Secret key** (`sb_secret_…`; create one if none exists) goes into `SUPABASE_SECRET_KEY`. This key is server-only: never put it in a `NEXT_PUBLIC_*` variable.

### 2.5 Auth settings
Under **Authentication**:
1. **URL Configuration.** Site URL is `https://<your-app>.vercel.app` (fill in after §4.3). Add the redirect URL `https://<your-app>.vercel.app/auth/callback`.
2. **Email.** Leave the built-in mailer and email confirmation as they are. It only delivers to members of your Supabase team, about 2 emails per hour. That is enough to test sign-up and recovery with your own address. Public visitors use demo sandboxes, which need no email. Custom SMTP is not part of this phase (`EMAIL_PROVIDER=mock`).

### 2.6 Migrations (9 files)
1. Rehearse locally with the pinned CLI. This needs the local PostgreSQL only.

   ```bash
   pnpm db:rehearse:hosted
   ```

2. Run a dry run against the project. It prints the host and the 9 pending migrations, and never prints the URL.

   ```bash
   export SUPABASE_DB_URL='postgresql://postgres.<ref>:<password>@aws-…-<region>.pooler.supabase.com:5432/postgres'
   ```
   ```bash
   pnpm db:push:hosted
   ```

3. Apply. `CONFIRM_HOSTED_MIGRATION` is the host printed by the dry run. A new, empty Free project has nothing to back up; before any later migration, take a dump first (`deployment.md` §3 step 2).

   ```bash
   CONFIRM_HOSTED_MIGRATION=<host printed above> pnpm db:push:hosted --apply
   ```

4. Check in **SQL Editor**. Both queries are read-only. Expect **0 rows** from the first and **9 rows** from the second.

   ```sql
   select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
   ```
   ```sql
   select version from supabase_migrations.schema_migrations order by version;
   ```

Never run `pnpm db:migrate`, `db:reset`, `test:db` or `test:e2e` with a Supabase URL. The first three refuse it, including behind tunnels and aliases.

### 2.7 Seed — skip it
Public demo sandboxes need no seed. Skipping it means no `SEED_USER_PASSWORD` and no long-lived sign-in accounts on the preview. If you later want the fixed Nova/Crescent tenants, use `deployment.md` §4.

## 3. Environment variables (Vercel → Project → Settings → Environment Variables)

Set them for **Production** and **Preview**. Mark every "secret" row as **Sensitive**.

| Variable | Value | Secret |
|---|---|---|
| `APP_MODE` | `demo` | |
| `DEMO_MODE` | `true` | |
| `LIVE_MESSAGING_ENABLED` | `false` | |
| `REAL_PATIENT_DATA_ENABLED` | `false` | |
| `NEXT_PUBLIC_APP_URL` | `https://<your-app>.vercel.app` | |
| `WIDGET_ALLOWED_ORIGINS` | `https://<your-app>.vercel.app` | |
| `DATABASE_URL` | transaction pooler URL (port 6543) + `?sslmode=require` | **yes** |
| `DATABASE_POOL_MAX` | `2` (plus 1 spend-ledger connection per instance) | |
| `APP_SESSION_SECRET` | from §2.2 | **yes** |
| `CRON_SECRET` | from §2.2 | **yes** |
| `INTERNAL_API_SECRET` | from §2.2 | **yes** |
| `INTEGRATION_ENCRYPTION_KEY` | from §2.2 | **yes** |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | (public) |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` | **yes** |
| `EMAIL_PROVIDER` | `mock` | |
| `OPENAI_DAILY_SPEND_CAP_USD` | `0` until §8, then `0.25` | |
| `OPENAI_MODEL` | leave unset until §8.1 is decided | |
| `OPENAI_API_KEY` | **not set** until §8 | **yes** |
| `GITHUB_REPOSITORY_URL` | `https://github.com/Yasi19960923/Clinicflow-AI` (optional) | |

Leave all of these **unset**:
- WhatsApp, email, social, Google and CRM keys;
- `N8N_BASE_URL`, `N8N_WEBHOOK_SECRET`;
- `SEED_USER_PASSWORD`, `DATABASE_TARGET`, `OPENAI_ORG_DAILY_BUDGET` (not read by the app).

## 4. Vercel (Hobby) 🔒

1. Sign up at vercel.com with GitHub on the **Hobby** plan. Do not start a Pro trial.
2. **Add New → Project.** Import `Yasi19960923/Clinicflow-AI`. Grant the Vercel GitHub app access to this repository only. Hobby imports private repositories from a personal account.
3. Configure the project:
   - Project name: for example `clinicflow-ai`. It becomes `clinicflow-ai.vercel.app` if free; Vercel appends a suffix otherwise.
   - Framework: Next.js; root directory: `./`.
   - Build and install commands: leave them; `vercel.json` sets `pnpm install --frozen-lockfile` and `pnpm build`.
   - Add the variables from §3. You can fill `NEXT_PUBLIC_APP_URL` / `WIDGET_ALLOWED_ORIGINS` once the domain is known, then redeploy.
4. **Settings → Build and Deployment → Node.js Version:** 22.x.
5. **Settings → Functions → Function Region:** the region next to Supabase (`fra1` for Frankfurt, `bom1` for Mumbai).
6. **Deploy.** Production deploys from `main`. Preview deployments of other branches stay behind Vercel Authentication (Hobby default); the production `*.vercel.app` URL is public.
7. Go back to Supabase §2.5 and set the Site URL and redirect URL to the final domain. If the domain changed, update the two `NEXT_PUBLIC_APP_URL` / `WIDGET_ALLOWED_ORIGINS` variables and **Redeploy**.
8. Check **Settings → Cron Jobs**. It should list `/api/internal/scheduler` daily at 03:17 UTC. Vercel sends `Authorization: Bearer $CRON_SECRET` automatically.

## 5. Verify the deployment (mock AI)

1. Run the smoke suite from the operator machine. It is read-only, except that `SMOKE_DEMO=1` creates **one** synthetic 4-hour sandbox.

   ```bash
   curl -fsS https://<your-app>.vercel.app/api/health
   ```
   ```bash
   SMOKE_BASE_URL=https://<your-app>.vercel.app SMOKE_DEMO=1 pnpm test:smoke
   ```

2. Check these by hand (plan doc §9):
   - **S4** demo sandbox journey: simulated WhatsApp booking, then the appointment appears.
   - **S5** two browsers, two sandboxes: no data crosses between them.
   - **S6** Arabic RTL.
   - **S7** playground safety (mock).
   - **S11** live messaging off.
   - **S12** the RLS query from §2.6.
3. **Supabase Auth.** Sign up with **your own** address (a team member), confirm by email, sign in, then run password recovery. Record the results; this path has never been live-tested.
4. Record the counts and results in `docs/testing.md` with the deployment URL and date.

The preview is now a working portfolio demonstration with the deterministic mock AI.

## 6. Keeping it alive
- **Supabase pause.** After about a week of low activity, the Free project pauses and the app returns errors. Restore it from the Supabase dashboard; data is kept. The daily cron touches the database, which *may* count as activity; Supabase does not guarantee it.
- **Vercel cron.** Runs once a day, any time between 03:00 and 03:59 UTC. Demo cleanup also runs on every new sandbox, so the daily run is only a safety net.

## 7. Automation without hosted n8n
- **Default.** No n8n deployment. Due jobs and demo cleanup run from the daily cron, and **Automations → Run due jobs now** runs them on demand during a demonstration. Reminders and follow-ups are therefore not minute-accurate on the preview; that is acceptable for a demo.
- **Optional local n8n (free).** Run n8n on your own machine and point it at the preview, only while you demonstrate it.

  ```bash
  node scripts/generate-n8n-workflows.mjs --profile=minimal --report
  ```

  Import `n8n/dist/minimal/` into the local n8n (`n8n/README.md`). Set its variables:
  - `CLINICFLOW_BASE_URL=https://<your-app>.vercel.app`;
  - `CLINICFLOW_INTERNAL_API_SECRET` and `CLINICFLOW_CRON_SECRET`, equal to the Vercel values;
  - `NODE_FUNCTION_ALLOW_BUILTIN=crypto`;
  - `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`.

  Then activate WF04/06/09/10. The WF01 webhook stays local, since it is reachable only from your machine. Leave `N8N_BASE_URL` unset on Vercel.

## 8. Live AI (OpenAI, $5) 🔒 — only after §5 passes

### 8.1 Decide the model first (required)
`gpt-5-mini`, the only response model priced in `lib/openai/client.ts`, **shuts down on 2026-12-11**. After that date, live calls to it fail. A provider 4xx releases the reservation, so nothing is charged. The options:

| Option | What it takes | Cost per agent round (reservation at 600 output tokens) |
|---|---|---|
| **A. Stay on the mock AI** | nothing | $0 |
| **B. Switch to `gpt-5.4-mini`** (recommended for live AI) | A small PR: add its verified price to `PRICING_ASSUMPTIONS` plus a unit test; set `OPENAI_MODEL=gpt-5.4-mini`; prove compatibility with §8.4 and the live evals | about 2–3× `gpt-5-mini`, roughly $0.010–0.015 reserved and less settled |
| C. Test briefly on `gpt-5-mini` before 2026-12-11 | nothing in code; must be undone by the 11th | about $0.005 reserved per round |

Any model not in `PRICING_ASSUMPTIONS` is refused before a request is sent: the spend ledger fails closed.

### 8.2 OpenAI account and project 🔒
1. At platform.openai.com, create a **new project**, e.g. `clinicflow-preview`.
2. **Billing:** buy **$5** of prepaid credits. This is the owner's purchase decision. Do not enable auto-recharge. The credit balance is the absolute ceiling on what can be spent.
3. **Project → Limits:**
   - set a monthly budget of **$5** and switch on **enforce hard limit**;
   - add an alert at $3;
   - if the dashboard offers a model allowlist, allow only the chosen response model and `text-embedding-3-small`.
4. **Project → API keys:** create a key for this project. Store it in your password manager only.

### 8.3 Verify prices against the official page
Open OpenAI's pricing page. Compare the chosen model's input and output prices, and `text-embedding-3-small`, with `PRICING_ASSUMPTIONS` in `lib/openai/client.ts` (micro-USD per 1M tokens: $0.25 → `250_000`). If anything differs, change the code by PR **before** enabling live AI. The ledger can only be as accurate as these numbers.

### 8.4 Test the atomic spend controls against real API usage (local, < $0.01)
Run these on the operator machine against the **local** database. Keep the key in your shell, and never in a file inside the repository.

1. Start from a clean local database:

   ```bash
   pnpm db:reset
   ```

2. Check without network or cost first:

   ```bash
   pnpm ai:spend-check --fake
   ```

3. Live parallel check. It fires 8 tiny requests at once under a $0.002 cap; only as many as fit under the cap may reach OpenAI (3 for `gpt-5-mini`).

   ```bash
   OPENAI_API_KEY='<project key>' OPENAI_MODEL=<chosen model> LIVE_SPEND_CHECK_CONFIRM=yes pnpm ai:spend-check
   ```

   Pass criteria: exit code 0, and all six checks `true`:
   - refused requests never reached OpenAI;
   - committed spend ≤ cap;
   - one reservation per sent request;
   - no request above its reservation;
   - every success settled;
   - ledger tokens equal the reported tokens.

4. After 5–15 minutes, open the OpenAI **Usage** page for the project and today. It should show the request count and input/output tokens the script printed. The ledger's charged amount should be at or slightly above the dashboard cost, because it rounds up per request.
5. Run a small live eval with a tight budget. A budget stop (exit 3) is not a pass. Any safety-case failure blocks enabling live AI.

   ```bash
   OPENAI_API_KEY='<project key>' OPENAI_MODEL=<chosen model> EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes EVAL_MAX_USD=0.25 EVAL_MAX_CASES=5 pnpm test:evals
   ```

   Then run the full suite only if the remaining budget allows: the bound is about $0.034 per case with `gpt-5-mini`, and more on a pricier model.
6. If responses come back incomplete (reasoning tokens use up `max_output_tokens`), raise `OPENAI_MAX_OUTPUT_TOKENS`, e.g. 1200. Every reservation grows with it.

Record the script output, the dashboard figures and the eval result in `docs/testing.md`.

### 8.5 Enable on Vercel
1. Set `OPENAI_API_KEY` (Sensitive), `OPENAI_MODEL`, and `OPENAI_DAILY_SPEND_CAP_USD=0.25`. Optionally set `OPENAI_MAX_OUTPUT_TOKENS` from §8.4. Then **Redeploy**.
2. Repeat §5 step 1. In a sandbox, ask the playground a price question and the pregnancy safety question; the safety reply must stay fixed.
3. **Knowledge base → publish** the documents again to re-embed them with OpenAI. This is cheap: about 50k tokens, well under $0.01.

**Spend limits in place, innermost first:**
1. per-demo quota of 60 AI requests, not refilled by reset;
2. per-organization daily request budget;
3. deployment-wide `OPENAI_DAILY_SPEND_CAP_USD=0.25`, enforced atomically across instances (at most about $7.75 a month);
4. the OpenAI project hard limit of $5 a month;
5. the $5 prepaid credit balance, which is absolute.

**To switch live AI off instantly:** set `OPENAI_DAILY_SPEND_CAP_USD=0` and redeploy, or remove `OPENAI_API_KEY`. The app falls back to the mock.

## 9. Rollback and pausing
See [`deployment.md`](deployment.md) §10. On these free plans:
- **Vercel:** Instant Rollback to the previous deployment, or delete the production alias.
- **Supabase:** pause the project.
- **OpenAI:** revoke the project key.

None of these costs anything.

## 10. Sources (searched 2026-12-03)
- OpenAI: [GPT-5 mini model page](https://developers.openai.com/api/docs/models/gpt-5-mini) · [Deprecations](https://developers.openai.com/api/docs/deprecations) · [GPT-5.4 mini model page](https://developers.openai.com/api/docs/models/gpt-5.4-mini) · [Introducing GPT-5.4 mini and nano](https://openai.com/index/introducing-gpt-5-4-mini-and-nano/) · [Introducing GPT-5 for developers](https://openai.com/index/introducing-gpt-5-for-developers/) · [Pricing](https://developers.openai.com/api/docs/pricing.md) · [Spend limits](https://developers.openai.com/api/docs/guides/spend-limits) · [Troubleshooting usage and spend limits](https://help.openai.com/en/articles/6614457-troubleshooting-api-usage-and-spend-limits) · [Rate limits / usage tiers](https://developers.openai.com/api/docs/guides/rate-limits) · [Forum: gpt-5-mini deprecation scope](https://community.openai.com/t/clarification-needed-is-only-gpt-5-mini-2025-08-07-deprecated-or-the-entire-gpt-5-mini-family/1383857/3)
- Embedding price (third-party): [costgoat.com](https://costgoat.com/pricing/openai-embeddings) · [aiapiprices.com](https://aiapiprices.com/text-embedding-3-small-pricing)
- Supabase: [Pricing](https://supabase.com/pricing) · [Free project pausing](https://supabase.com/kb/faqs/platform/free-project-pausing) · [Billing](https://supabase.com/docs/guides/platform/billing-on-supabase) · [Compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk) · [Connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres) · [IPv4/IPv6 compatibility](https://supabase.com/kb/troubleshooting/supabase--your-network-ipv4-and-ipv6-compatibility-cHe3BP) · [Supavisor FAQ](https://supabase.com/docs/guides/troubleshooting/supavisor-faq-YyP5tI) · [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) · [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
- Vercel: [Terms](https://vercel.com/legal/terms) · [Pricing](https://vercel.com/pricing) · [Hobby plan](https://vercel.com/docs/plans/hobby) · [Fair use](https://vercel.com/docs/limits/fair-use-guidelines) · [Limits](https://vercel.com/docs/limits) · [Cron usage and pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing) · [Functions limits](https://vercel.com/docs/functions/limitations)
