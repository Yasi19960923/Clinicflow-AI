# Deployment and rollback runbook

> **v0.5.0:** the concrete setup for the chosen free plans (Supabase Free, Vercel Hobby, OpenAI $5) is [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md); this runbook stays the general reference.
>
> **Status (2026-12-03): deployed as a hosted preview.** v0.5.0 runs at https://clinicflow-ai-azure.vercel.app on Vercel Hobby (`fra1`) with Supabase Free, in demo mode with the mock AI and messaging disabled. It was set up with this runbook and [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md); the evidence is in [`hosted-preview-evidence.md`](hosted-preview-evidence.md). No hosted n8n was provisioned and no OpenAI key is configured. Every step that costs money or enables live AI or messaging remains an owner decision.

**Topology:** Vercel (Next.js) · Supabase (PostgreSQL 16 + pgvector + **Supabase Auth**) · separately hosted n8n (primary scheduler) · OpenAI (optional, budget-capped).

**Environments:**
- local development;
- preview (synthetic data, its own Supabase project);
- portfolio demonstration (`APP_MODE=demo`).

Never point a preview at a database that holds real data. `REAL_PATIENT_DATA_ENABLED=true` stops the app from starting.

## 1. Safety rails built into the tooling

| Risk | Rail | Where |
|---|---|---|
| Applying the local auth shim to Supabase, or dropping its `auth` schema | `pnpm db:migrate`, `db:reset` and `test:db` refuse a hosted Supabase URL: the direct host (`db.<ref>.supabase.co`), the pooler (`*.pooler.supabase.com`), and any host when the user name is Supavisor's `<role>.<project-ref>`. Other non-local hosts need `ALLOW_REMOTE_DB_TOOLING=1`. Because a host name can be an SSH tunnel, a hosts-file alias or a CNAME, every command also fingerprints the **server** first (Supabase roles or `auth.schema_migrations`) and refuses whatever the URL says. | `lib/db/target.ts`, `scripts/db.ts` |
| Writing `auth.users` directly on Supabase | All user creation and deletion goes through `lib/auth/identity.ts`. On Supabase that means the Auth Admin API with `SUPABASE_SECRET_KEY`, and it fails closed without it. The local-shim backend checks the same server fingerprint before every direct `auth.users` write. The built-in password provider is refused on a Supabase database. | `lib/auth/identity.ts`, `features/auth/local-auth.ts` |
| Accidental hosted migration | `pnpm db:push:hosted` is a dry run by default. `--apply` also needs `CONFIRM_HOSTED_MIGRATION=<database host>`. The connection URL is never printed. | `scripts/db-hosted.ts` |
| Plaintext DB connections | Non-local hosts default to TLS (`sslmode=require`) unless the URL or `PGSSLMODE` sets it. | `lib/db/target.ts` → `lib/db/index.ts` |
| E2E suite wiping a deployment | `pnpm test:e2e` only starts its own local server and resets its own local database (and `db:reset` now refuses hosted URLs). Deployments are checked with `pnpm test:smoke`, which only speaks HTTP and is read-only by default. | `playwright.smoke.config.ts` |
| Paid AI for anonymous visitors | Live AI needs an OpenAI key **and** the organization in `LIVE_AI_ORGANIZATION_IDS`; demo sandboxes are always refused (`is_demo`). Everyone else uses the mock. | `features/ai-agent/live-access.ts` |
| Runaway AI spend | `OPENAI_DAILY_SPEND_CAP_USD` (deployment-wide, default $0.50/day, `0` blocks live calls) is enforced by atomic reservations shared by every paid request (see "AI spend controls" below). Each live organization also needs an ACTIVE billing period with an AI allowance, reserved in the same transaction, plus a per-organization rate limit and a database kill switch (`docs/commercial-ai-billing.md`). The per-org request budget and demo quotas still apply. Live evals need `EVAL_LIVE_CONFIRM=yes` and reserve each case's worst-case cost against `EVAL_MAX_USD` before it runs. | `features/ai-agent/spend.ts`, `tests/ai-evals/budget.ts` |
| n8n execution quota | Schedule profiles with an executions-per-month report and `--max-executions` check. | `scripts/n8n-schedule.mjs` |
| Live messaging | `LIVE_MESSAGING_ENABLED=false` and demo mode; provider keys stay unset. | `lib/env.ts`, `sendOutbound()` |
| Forged sessions on a demo-mode preview | The dev-only session secret fallback is used only against a local database. A hosted `DATABASE_URL` requires `APP_SESSION_SECRET` (≥ 32 characters). | `lib/env.ts` (`sessionSecret`) |

### AI spend controls
Every paid OpenAI request goes through `guardedLiveCall()` in `features/ai-agent/spend.ts`. That covers each agent response round (tool-calling rounds included), query and indexing embeddings, background jobs, and live evals.

1. **Price it.** Only models in the verified pricing registry `MODEL_PRICING` (`lib/openai/client.ts`, with verification date and official sources per entry) can be called live. Deprecated models (`DEPRECATED_MODELS`, e.g. `gpt-5-mini`, shutdown 2026-12-11) and any other model are refused before anything is sent; there is no silent fallback.
2. **Reserve the worst case.** The request's maximum cost is its input-token upper bound at the **uncached** input rate plus `max_output_tokens` (which includes reasoning tokens), multiplied by the permitted HTTP attempts (`OPENAI_SDK_MAX_RETRIES + 1`). It is reserved in `private.ai_spend_days` / `private.ai_spend_reservations` by one conditional `UPDATE` that keeps committed spend ≤ the cap. The reservation runs in its own short transaction on a separate one-connection pool and commits *before* the request is sent, so every instance sees it at once. A ledger error refuses the request.
3. **Reconcile.**

   | Outcome | Ledger result |
   |---|---|
   | Success with reported usage | Settled to the actual cost; the unused part is released. |
   | Success without usage | Stays charged at the reservation. |
   | Provider 4xx (except 408) | Released; nothing was billed. |
   | Timeout, network error, 5xx | Stays charged (`UNCERTAIN`). |
   | Process dies mid-call | The reservation expires (`OPENAI_TIMEOUT_MS` + 60 s) and stays charged (`EXPIRED`). A late report can still settle it. |

   The SDK client runs with `maxRetries: OPENAI_SDK_MAX_RETRIES` (0), so one reservation covers exactly one request. Reported `output_tokens` already include `reasoning_tokens` and are counted once.

**Assumptions behind the guarantee.**
- The input-token upper bound is the UTF-8 byte length of the serialized request (instructions, tool and output schemas, every input item) + 256 tokens, plus the earlier rounds' output tokens again for carried-forward reasoning items. OpenAI's byte-level BPE tokenizers use at least one byte per token.
- Tool results are cut to 8,000 UTF-8 bytes. With `parallel_tool_calls: false`, a round that returns more than one tool call ends the turn (handover).
- Embedding inputs are bounded by their byte length + 8 tokens each.

Under these assumptions and the listed prices, concurrent requests cannot take the day's committed spend above the cap. If a provider ever reports more than the bound, the actual amount is recorded and logged (`ai.spend_bound_exceeded`), and later requests are refused once the cap is reached. The ledger is in the `private` schema (service role only, not exposed through the Data API). It holds one deployment-wide total per UTC day and, since the per-organization budgets migration, one total per clinic billing period; each reservation records both.

**Per-organization budgets** (migration `20261207000100_ai_org_budgets`, `docs/commercial-ai-billing.md`). The same reservation transaction also:
- checks the platform kill switch (`private.ai_platform_controls`; `pnpm ai:budget platform-pause`, effective immediately without a redeploy);
- re-checks that the organization exists, is not archived, is not a demo sandbox and is on `LIVE_AI_ORGANIZATION_IDS`;
- admits the request against that organization's ACTIVE billing period (`committed + worst case <= allocated`);
- limits the organization to `AI_ORG_LIVE_REQUESTS_PER_MINUTE` paid requests per rolling minute.
Any refusal rolls back both budgets, and nothing is sent. Settlement charges the reservation's own period and day, even after a boundary. Owners and admins get in-app notices at 80 %, 90 % and 100 %. Per-clinic cost reporting reads this ledger, not `ai_usage_events`. Allowances are managed with `pnpm ai:budget` (refuses non-local databases without `CONFIRM_HOSTED_LEDGER_WRITE=<host>`).

With `gpt-5.4-mini` ($0.75 / $4.50 per 1M input / output tokens) and the default `max_output_tokens` (600), a first agent round reserves about $0.014 and a worst-case 4-round turn about $0.10 (measured on the seeded tenant). Settlement returns the unused part, so the default $0.50 cap is consumed by actual spend, plus whatever is in flight. Credits and OpenAI's project hard limit are backstops, not an instantaneous cutoff.

**Checking it against the real API.** `pnpm ai:spend-check` (local database only) fires parallel tiny requests under a temporary cap and compares the ledger with the usage OpenAI reports. See [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md) §8.4.

## 2. Prerequisites (owner decisions)
1. 🔒 Supabase project (region next to the Vercel function region; see the plan, §Region choice). Enable `vector`.
2. 🔒 Vercel project from GitHub `main`.
3. 🔒 n8n host (self-hosted recommended, or n8n Cloud with the `preview` or `minimal` schedule profile).
4. 🔒 OpenAI project key with a **project budget limit** set in the OpenAI dashboard (optional; the mock provider is used without it).

## 3. Database: migrations

Hosted migrations use the official Supabase CLI, pinned at `3.2.0` in `scripts/db-hosted.ts`. They are never run through `scripts/db.ts`. The CLI records versions in `supabase_migrations.schema_migrations`.

1. Rehearse locally. This needs only local PostgreSQL. It runs `supabase db push` against a disposable database where the shim stands in for Supabase's auth schema, then runs the SQL policy tests there.

   ```bash
   pnpm db:rehearse:hosted
   ```

2. Take a backup first. On Pro, confirm the latest daily backup or create one. On Free, use:

   ```bash
   npx supabase@3.2.0 db dump --remote="$SUPABASE_DB_URL" -f schema-$(date +%F).sql
   ```
   ```bash
   npx supabase@3.2.0 db dump --remote="$SUPABASE_DB_URL" --data-only -f data-$(date +%F).sql
   ```
   (The CLI runs `pg_dump` in Docker; on a machine without Docker use `pg_dump "$SUPABASE_DB_URL" -Fc -f backup.dump` with a PostgreSQL 16+ client.)

3. Dry run against the project. `SUPABASE_DB_URL` is the direct connection or session pooler (port 5432) from Supabase → Connect.

   ```bash
   SUPABASE_DB_URL='postgresql://…' pnpm db:push:hosted
   ```

4. Apply. Set `CONFIRM_HOSTED_MIGRATION` to the host printed by the dry run.

   ```bash
   SUPABASE_DB_URL='postgresql://…' CONFIRM_HOSTED_MIGRATION=<db host> pnpm db:push:hosted --apply
   ```

5. Run these read-only checks in the Supabase SQL editor. The first query should return 0 rows (a table without RLS). The second should return 10 rows.

   ```sql
   select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
   ```

   ```sql
   select version from supabase_migrations.schema_migrations order by version;
   ```

The migrations create `vector`, `btree_gist` and `pg_trgm` without a schema, so on Supabase they land in `public`. The Security Advisor shows a warning for this. It is accepted for the synthetic preview; moving them to `extensions` would need a new, tested forward migration.

## 4. Database: synthetic seed (optional)

Seeding a hosted project creates the sign-in users through the **Supabase Auth Admin API**. The command refuses to run without `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY` and an explicitly chosen `SEED_USER_PASSWORD` (the local default is rejected). Run it once from the operator machine:

```bash
DATABASE_URL="$SUPABASE_DB_URL" NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY='sb_secret_…' SEED_USER_PASSWORD='<strong unique value>' pnpm db:seed
```

If the seed fails, the users it already created are deleted again. Public demo sandboxes need no seed at all.

## 5. Authentication on a hosted database

On a Supabase database the built-in password provider is disabled, so **Supabase Auth must be configured**:
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` handle sign-in, sign-up and password recovery.
- `SUPABASE_SECRET_KEY` (server-only) is used by demo sandboxes and the seed to create and delete synthetic users.

In Supabase → Authentication → URL Configuration:
- Site URL: `https://<app>`.
- Redirect allowlist: `https://<app>/auth/callback`.

How it works:
- **Session refresh.** `proxy.ts` refreshes Supabase sessions.
- **Email links.** `/auth/callback` exchanges PKCE codes and token hashes, and only redirects to same-origin paths.
- **Password recovery.** Recovery goes through the callback session.
- **Profiles.** A `profiles` row is created on the first authenticated request.
- **Invitations.** Acceptance compares against the email verified by Supabase Auth.

**Status:** implemented against `@supabase/ssr` 0.12.7 and `@supabase/supabase-js` 2.120.0, and **not live-tested**. The Admin API path is integration-tested against a stub GoTrue server (`tests/integration/supabase-identity.test.ts`).

## 6. Vercel
- **Build settings.** Framework Next.js, Node 22. `vercel.json` sets `pnpm install --frozen-lockfile` and `pnpm build`. The build needs no environment variables (verified).
- **Region.** Set the **function region** next to the Supabase region in Project Settings → Functions (for example `fra1` with `eu-central-1`). The region is deliberately not hard-coded in `vercel.json`.
- **Environment variables.** See the plan, §5, for the full table. Key points:
  - `DATABASE_URL` is the Supavisor **transaction** pooler (port 6543) with `?sslmode=require`; `DATABASE_POOL_MAX=2`.
  - `APP_MODE=demo`, `DEMO_MODE=true`, `LIVE_MESSAGING_ENABLED=false`.
  - Set the Supabase Auth variables (§5).
  - `OPENAI_DAILY_SPEND_CAP_USD` defaults to 0.5. It is enforced atomically across all instances (see §1, "AI spend controls"). Also set an OpenAI project budget as an independent limit.
  - `OPENAI_MODEL` defaults to `gpt-5.4-mini`. `LIVE_AI_ORGANIZATION_IDS` lists the organizations allowed to use live AI; leave it empty to keep everyone on the mock.
  - The spend ledger uses one extra database connection per instance besides `DATABASE_POOL_MAX`.
- **Route durations.** Routes that call the model, seed sandboxes or run job batches declare `maxDuration` (30–60 s).
- **Cron.** `vercel.json` registers a **daily** `GET /api/internal/scheduler` at 03:17 UTC, which the Hobby plan allows. Vercel sends `Authorization: Bearer $CRON_SECRET`. It is a safety net for demo cleanup and due jobs; n8n is the primary scheduler.

## 7. n8n

Self-hosted (`docker-compose.yml`) or n8n Cloud. The required variables are listed in the plan, §5.

1. Generate the workflows for the plan you chose and check the monthly execution budget:

   ```bash
   node scripts/generate-n8n-workflows.mjs --profile=preview --report --max-executions=10000
   ```

| Profile | For | Scheduler workflows (always active) | Event executors (optional) |
|---|---|---|---|
| `standard` (committed in `n8n/workflows/`) | self-hosted, unlimited | 14,167 / month | 312,480 / month |
| `preview` (→ `n8n/dist/preview/`) | n8n Cloud Pro (10k) | 5,239 / month | 20,832 / month |
| `minimal` (→ `n8n/dist/minimal/`) | n8n Cloud Starter (2.5k) | 2,449 / month | 10,416 / month |

   Per-workflow overrides go in `N8N_SCHEDULE_OVERRIDES='{"wf04_appointment_reminder":"*/10 * * * *"}'`. Figures assume a 31-day month.

2. Import the workflows. Use the profile's output folder for non-standard profiles:

   ```bash
   n8n import:workflow --separate --input=n8n/workflows
   ```

3. Activate WF04/06/09/10 only. Activate event executors only after switching their job types to the n8n executor in ClinicFlow → Automations.

4. Create the WF01 Header Auth credential **in the n8n UI**. Never commit it.

## 8. Deployment sequence
1. Merge the release to `main` with CI green.
2. Database: §3, then optionally §4.
3. Vercel: create the project, set environment variables **without** `OPENAI_API_KEY`, and deploy a Preview.
4. **Smoke test the Preview (§9).** Promote to production only if every check passes.
5. Configure the Supabase Auth URLs (§5) and verify demo sandbox, sign-up confirmation, sign-in and password recovery by hand.
6. 🔒 Add `OPENAI_API_KEY` and `LIVE_AI_ORGANIZATION_IDS`, keep `OPENAI_DAILY_SPEND_CAP_USD`, redeploy, and repeat §9 with `SMOKE_DEMO=1`. The scheduler (or Automations → Run due jobs now) re-indexes the authorized organizations' documents in the OpenAI embedding space; check retrieval with `pnpm kb:verify` first (`hosted-preview-v0.5.0.md` §10.2).
7. n8n: §7. Then confirm scheduler runs in Automations history.
8. Record the results (counts, run IDs) in `docs/testing.md` and the PR.

## 9. Smoke tests (non-destructive)

Read-only checks: health, nonce CSP and security headers, Arabic RTL, auth pages, authentication on protected pages and APIs, machine endpoints, absence of dev tools, robots/sitemap and noindex.

```bash
SMOKE_BASE_URL=https://<preview-or-production-url> pnpm test:smoke
```

Add the demo sandbox check. It creates **one** isolated, synthetic, 4-hour sandbox and verifies that live messaging is off, the session cookie flags, and that demo visitors cannot create organizations:

```bash
SMOKE_BASE_URL=https://<url> SMOKE_DEMO=1 pnpm test:smoke
```

For Vercel Deployment Protection, also set `VERCEL_AUTOMATION_BYPASS_SECRET`.

Manual checks that the suite does not automate are in the plan, §9: S4/S5 scenario journeys, S7 AI safety, S8 live evals, S10 n8n WF01 and S12 RLS.

Live evals run from the operator machine against a **local** seeded database.

- Before **every** case (the first included), the runner computes a conservative upper bound on that case's cost (`evalCaseUpperBound` in `tests/ai-evals/budget.ts`) and reserves it against `EVAL_MAX_USD`.
- The bound covers the first request's input bound, `max_output_tokens` for each of the 4 possible rounds, carried-forward output, up to one 8 KB tool result per round, and up to 4 query embeddings. It is about $0.034 per case at the defaults.
- A case that does not fit is rejected and never sent. After a case, its actual charged cost from the spend ledger replaces the reservation.
- If pricing is missing, the run stops before sending anything (exit 2). If a case costs more than its bound, the run stops.
- Rejections or a budget stop exit 3, never as a pass.

```bash
OPENAI_API_KEY=… EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes EVAL_MAX_USD=0.50 pnpm test:evals
```

## 10. Rollback

| Component | Trigger | Procedure |
|---|---|---|
| App (Vercel) | failed smoke test, error spike | **Instant Rollback**: promote the previous production deployment in the dashboard (no rebuild). Fix forward via a PR. |
| Schema | failed or bad migration | Migrations are forward-only. The CLI applies each file in its own transaction: a failing file is rolled back completely and not recorded, while earlier files in the same push stay applied (verified locally with CLI 3.2.0). Fix with a **compensating migration** through §3. Restore the backup from step 2 of §3 only for data loss; restoring discards later writes. App and schema stay compatible because every migration so far is additive. |
| Seeded data | corrupted demo data | Sandboxes self-reset and expire. For the seeded tenants, restore the pre-seed backup or re-create the preview project (synthetic data only). |
| Supabase Auth config | sign-in broken after a change | Revert URL configuration in Supabase. Public demo sandboxes keep working, because they use the app's own session cookie. |
| OpenAI | cost or quality problem | `pnpm ai:budget platform-pause --reason "…"` (immediate, no redeploy; hosted DB needs `CONFIRM_HOSTED_LEDGER_WRITE`), or pause one clinic with `pnpm ai:budget pause`. Or set `OPENAI_DAILY_SPEND_CAP_USD=0` (immediate on the next deploy or env reload), or remove `OPENAI_API_KEY` to fall back to the mock provider. Per organization: disable automated AI replies in AI agent settings (instant). |
| n8n | runaway or failing workflows | Deactivate the workflows. In ClinicFlow → Automations, switch job types back to the **built-in** executor. Regenerate with a lighter profile. |
| Secrets | suspected exposure | Rotate per `SECURITY.md`. Changing `APP_SESSION_SECRET` invalidates sessions. Update `CRON_SECRET` and `INTERNAL_API_SECRET` in Vercel **and** n8n together. Rotate `SUPABASE_SECRET_KEY` in Supabase. Revoke the OpenAI key. |
| Whole preview | anything unexpected | Remove the production alias or enable password protection, pause the Supabase project, and stop n8n. |

## What was verified (locally, 2026-12-03)

**Hosted migration rehearsal.** `pnpm db:rehearse:hosted` with Supabase CLI 3.2.0:
- 10/10 migrations applied and recorded (re-run after the embedding-space migration);
- a second dry run reports "up to date";
- SQL policy tests pass 5/5.

**Refusals.**
- `db:migrate`, `db:reset`, `test:db` and `db:seed` (without Admin API credentials) refuse a `*.pooler.supabase.com` URL;
- `db:reset` refuses another remote host;
- `db:push:hosted` refuses localhost, and `--apply` refuses without confirmation.

**Production build with no environment variables:** succeeds.

**`pnpm test:smoke` against a local production build:** 12/12, including the demo sandbox check.

**Not verified.** No real Supabase project, Vercel deployment, Supabase Auth email flow, OpenAI call or hosted n8n was exercised.
