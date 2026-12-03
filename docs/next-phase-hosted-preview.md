# Next phase — hosted production preview (plan, not yet executed)

> **v0.5.0 (2026-12-03):** the owner chose Supabase Free, Vercel Hobby, OpenAI with a $5 budget, no hosted n8n and mock email. The exact steps are in [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md), which supersedes §3, §5 and §7 here for that configuration. Since PR #3 the live model is **`gpt-5.4-mini`** (`gpt-5-mini` is deprecated, shutdown 2026-12-11), live AI is limited to organizations in `LIVE_AI_ORGANIZATION_IDS`, and the default daily cap is $0.50 (that guide, §1–§2).
>
> **Status:** planning document prepared after the v0.3.0 review (2026-12-03). **Superseded:** a free hosted preview (Vercel Hobby + Supabase Free, mock AI, no hosted n8n) was deployed on 2026-12-03. See [`hosted-preview-evidence.md`](hosted-preview-evidence.md). Live OpenAI and hosted n8n from this plan have **not** been provisioned. The original text follows. Update for v0.4.0 (PR #2): the pre-deployment code tasks in §4 are implemented and tested locally; the step-by-step runbook is now [`deployment.md`](deployment.md), which takes precedence where the two differ. No account was created, no paid plan was purchased and no credential was requested. Every step that creates infrastructure, costs money or requires a credential is marked **🔒 AUTHORIZATION GATE** and must be approved by the project owner first.

## 1. Goals and hard guardrails

**Goal:** a publicly reachable *production preview* of ClinicFlow AI running the real hosted stack — Supabase (PostgreSQL + pgvector), Vercel (Next.js), live OpenAI Responses API and hosted n8n — with **synthetic data only**.

**Guardrails (unchanged from v0.3.0; enforced in code where possible):**

| Guardrail | Setting / mechanism |
|---|---|
| No real patient data | `REAL_PATIENT_DATA_ENABLED=false` (the app refuses to start if `true` — `lib/env.ts`) |
| No live external messaging | `LIVE_MESSAGING_ENABLED=false`; WhatsApp/email/social keys left **empty** (simulators and mock outbox stay active); `EMAIL_PROVIDER=mock` |
| Demo isolation | `APP_MODE=demo`, `DEMO_MODE=true` (isolated, expiring sandboxes; external messaging disabled in sandboxes) |
| Bounded AI spend | OpenAI **project-level budget limit** set in the OpenAI dashboard + `OPENAI_DAILY_SPEND_CAP_USD` (deployment-wide estimated USD/day, enforced by an atomic worst-case reservation before every paid request, concurrency-safe across instances) + the per-organization daily request budget (AI agent settings) + demo quotas; live evals need `EVAL_LIVE_CONFIRM=yes` and reserve each case's worst-case cost against `EVAL_MAX_USD` before it runs |
| No paid infrastructure without approval | every 🔒 gate below |
| Synthetic seed only | `pnpm db:seed` creates the fictional Nova/Crescent tenants; no imports of real data |

## 2. Target topology

```mermaid
flowchart LR
  V[Visitors] --> VC[Vercel — Next.js app<br/>function region pinned next to the DB]
  VC -->|DATABASE_URL — Supavisor transaction pooler :6543| SB[(Supabase Postgres 16 + pgvector)]
  VC -->|Responses API + embeddings, budget-capped| OA[OpenAI API]
  N8N[n8n — self-hosted VPS (recommended) or n8n Cloud] -->|Bearer CRON_SECRET → /api/internal/scheduler| VC
  N8N -->|HMAC INTERNAL_API_SECRET → /api/internal/*| VC
  T[Header-auth test client] -->|WF01 webhook| N8N
```

### Region choice
- At the time of research, **Supabase's region list did not show a UAE region** (AWS `me-central-1`). Confirm at <https://supabase.com/regions> before creating the project. With synthetic data, residency is not a blocker for the preview, but it must be re-assessed before any real data (UAE PDPL / Federal Law No. 2 of 2019; see `docs/privacy-and-compliance.md`).
- **Recommendation:** Supabase in **Mumbai (`ap-south-1`)** or **Frankfurt (`eu-central-1`)**, and pin Vercel Functions to the matching region (`bom1` / `fra1`). Database round-trips dominate latency; Vercel's Dubai region (`dxb1`) exists but would sit far from the database.

## 3. 🔒 Authorization gates (owner decisions)

| # | Decision | Options (see §8 for costs) | Recommendation |
|---|---|---|---|
| G1 | Supabase plan | Free (pauses after ~7 days of inactivity, no backups) · Pro (~$25/org/month incl. compute credits, daily backups) | Free for the first deploy rehearsal; Pro once the preview is shared |
| G2 | Vercel plan | Hobby (free, **personal non-commercial use only**, cron at most daily) · Pro (~$20/seat/month) | Hobby is sufficient technically (n8n does the scheduling); choose Pro if the preview is used commercially |
| G3 | n8n hosting | Self-hosted on a small VPS (~$5–15/month, unlimited executions) · n8n Cloud (Starter ~2,500 executions/month, Pro ~10,000) | **Self-hosted** with the `standard` schedule profile (14,167 executions/month for the four scheduler workflows); on n8n Cloud use the `preview` (5,239) or `minimal` (2,449) profile (§7) |
| G4 | OpenAI | New OpenAI *project* with its own API key and a hard monthly budget | $10–20/month budget cap for the preview |
| G5 | Domain | `*.vercel.app` (free) · custom domain | `*.vercel.app` for the preview |
| G6 | Email | keep `EMAIL_PROVIDER=mock` | keep mock (no live messaging) |

The owner creates the accounts and enters payment details personally; secrets are entered **directly** into Vercel / Supabase / n8n / OpenAI dashboards (or the cloud session's secure credential form) — never pasted into chat, commits or issues.

## 4. Pre-deployment code tasks (must land, with tests, before connecting to Supabase)

> **v0.4.0 status:** 1 ✅ (`lib/db/target.ts`, `scripts/db.ts`, unit tests) · 2 ✅ differently: pinned CLI 3.2.0 wrapper `pnpm db:push:hosted` (`--remote=<url>`, no `link`/`config.toml` needed) plus `pnpm db:rehearse:hosted` · 3 ✅ `pnpm test:smoke` (`SMOKE_BASE_URL`) · 4 ✅ resolved in code instead of on the preview: the app never writes `auth.users` on Supabase — users are managed through the Supabase Auth Admin API (`lib/auth/identity.ts`) and the built-in password provider is disabled there, so **Supabase Auth is required on the hosted preview** · 5 accepted for the preview (documented in `deployment.md` §3) · 6 ✅ documented; non-local connections also default to TLS.

Found while preparing this plan; each is small and in scope for the deployment phase:

1. **Guard the local DB tooling against hosted databases (blocking).** `pnpm db:migrate` applies `supabase/bootstrap/local-shim.sql` (creates `auth.users`, `auth.uid()`, roles) and `pnpm db:reset` **drops the `auth` schema**. Both must refuse to run unless the host is local (`localhost`/`127.0.0.1`/CI service) — add an explicit check in `scripts/db.ts` plus a unit test. Hosted migrations go through the Supabase CLI only (§6).
2. **Supabase CLI project config.** Run `npx supabase@<pinned version> init` once to add `supabase/config.toml` (no local stack needed) and commit it; pin the CLI version in `package.json` scripts.
3. **Remote smoke-test mode for Playwright.** The current E2E config starts a local server and **resets the database** — it must never run against the preview. Add a `smoke` project driven by `E2E_BASE_URL` (no `webServer`, no DB reset, read-mostly tests that use a fresh demo sandbox) and a `pnpm test:smoke` script.
4. **Verify the built-in auth against Supabase's `auth.users`.** Local auth and demo sandboxes insert into `auth.users` (`features/auth/local-auth.ts`, `features/demo/session.ts`, `features/demo/seed.ts`). On Supabase the table has more columns and the `auth` schema is owned by `supabase_auth_admin`. Verify on the preview project (task in §7, step 6); fallback: Supabase Auth (`NEXT_PUBLIC_SUPABASE_URL` / `_PUBLISHABLE_KEY`) for staff and demo sandboxes created through the Admin API.
5. **Extensions schema.** Migrations create `vector`, `btree_gist` and `pg_trgm` without a schema; on Supabase they land in `public` (Security Advisor warning). Decide: accept for the preview, or add a forward migration that installs them in `extensions` (Supabase convention) — must be tested locally first.
6. **Serverless pool size.** Set `DATABASE_POOL_MAX=2` on Vercel (each function instance holds its own pool; Supavisor multiplexes). `prepare: false` is already set (`lib/db/index.ts`), which transaction pooling requires.

## 5. Environment variables

Generate secrets locally, store them in a password manager, and paste them only into the platform dashboards.

```bash
openssl rand -base64 48   # APP_SESSION_SECRET, CRON_SECRET, INTERNAL_API_SECRET, N8N_WEBHOOK_SECRET (one value each)
```
```bash
openssl rand -base64 32   # INTEGRATION_ENCRYPTION_KEY (exactly 32 bytes) and N8N_ENCRYPTION_KEY
```

### Vercel (Preview and Production environments of the preview project)
| Variable | Value | Secret | Notes |
|---|---|---|---|
| `APP_MODE` | `demo` | no | keeps sandboxes + simulators; `production` is for a later, separate decision |
| `DEMO_MODE` | `true` | no | |
| `LIVE_MESSAGING_ENABLED` | `false` | no | hard requirement |
| `REAL_PATIENT_DATA_ENABLED` | `false` | no | app refuses to start if `true` |
| `NEXT_PUBLIC_APP_URL` | `https://<project>.vercel.app` | no | canonical URL, OG/sitemap |
| `GITHUB_REPOSITORY_URL` | `https://github.com/Yasi19960923/Clinicflow-AI` | no | optional |
| `DATABASE_URL` | Supavisor **transaction** pooler URI (port **6543**), `sslmode=require` | **yes** | from Supabase → Connect |
| `DATABASE_POOL_MAX` | `2` | no | see §4.6 |
| `APP_SESSION_SECRET` | 48-byte random | **yes** | ≥ 32 chars; required on a hosted database since v0.5.0 (no dev fallback) |
| `CRON_SECRET` | random | **yes** | shared with n8n |
| `INTERNAL_API_SECRET` | random | **yes** | shared with n8n (`CLINICFLOW_INTERNAL_API_SECRET`) |
| `INTEGRATION_ENCRYPTION_KEY` | base64 32 bytes | **yes** | AES-256-GCM for stored integration secrets |
| `N8N_BASE_URL` | `https://n8n.<your-domain>` | no | shown as configured in Automations |
| `N8N_WEBHOOK_SECRET` | random | **yes** | HMAC for `/api/webhooks/n8n` |
| `OPENAI_API_KEY` | project key (🔒 G4) | **yes** | leave empty until the live-AI step |
| `OPENAI_MODEL` | `gpt-5.4-mini` (default; must be in `MODEL_PRICING`) | no | deprecated or unpriced models are refused |
| `LIVE_AI_ORGANIZATION_IDS` | empty until live AI is authorized | no | comma-separated organization ids allowed to use live AI; demo sandboxes are always refused |
| `OPENAI_EMBEDDING_MODEL` | `text-embedding-3-small` | no | 1536 dims — matches `vector(1536)` |
| `OPENAI_MAX_OUTPUT_TOKENS` | `600` | no | |
| `OPENAI_ORG_DAILY_BUDGET` | leave unset | no | declared in `lib/env.ts` but **not read by the app** (found in v0.4.0). The per-organization daily request budget is set in AI agent settings (`ai_configurations.daily_request_budget`); the deployment-wide cap is `OPENAI_DAILY_SPEND_CAP_USD` |
| `OPENAI_TIMEOUT_MS` | `20000` | no | |
| `EMAIL_PROVIDER` | `mock` | no | |
| `WIDGET_ALLOWED_ORIGINS` | `https://<project>.vercel.app` | no | |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | no | **required** on a Supabase database (v0.4.0): Supabase Auth replaces the built-in password provider |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | no (public) | sign-in / sign-up / recovery |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` | **yes** | server-only; Admin API for demo sandboxes and seeding — never exposed to the browser |
| `OPENAI_DAILY_SPEND_CAP_USD` | `0.5` | no | deployment-wide estimated live spend per UTC day; `0` blocks live calls |
| WhatsApp, email, social, Google, CRM keys | **unset** | — | simulators/mocks stay active |
| `SEED_USER_PASSWORD` | **not set on Vercel** | — | only used on the operator's machine when seeding |

### n8n (self-hosted `docker-compose.yml`, or n8n Cloud variables)
| Variable | Value |
|---|---|
| `N8N_ENCRYPTION_KEY` | random, **back it up** — losing it makes stored n8n credentials unreadable |
| `CLINICFLOW_BASE_URL` | `https://<project>.vercel.app` |
| `CLINICFLOW_INTERNAL_API_SECRET` | = app `INTERNAL_API_SECRET` |
| `CLINICFLOW_CRON_SECRET` | = app `CRON_SECRET` |
| `NODE_FUNCTION_ALLOW_BUILTIN` | `crypto` |
| `N8N_BLOCK_ENV_ACCESS_IN_NODE` | `false` (Code nodes read the two secrets above) |
| `N8N_HOST`, `N8N_PROTOCOL=https`, `WEBHOOK_URL` | public HTTPS hostname behind a TLS reverse proxy |
| `GENERIC_TIMEZONE` | `Asia/Dubai` |
| WF01 Header Auth credential | created **in the n8n UI** (name + random value); never committed |

### Operator machine (one-off; never committed)
`SUPABASE_DB_URL` (direct connection or session pooler, port 5432 — for migrations and seeding), `SUPABASE_SECRET_KEY` + `NEXT_PUBLIC_SUPABASE_URL` (seeding through the Admin API), `SEED_USER_PASSWORD` (strong, unique; or skip seeding — public demo sandboxes need none). No CLI login/access token is needed for `--remote=<url>`.

## 6. Migration and seeding commands

Superseded by the v0.4.0 wrappers (details and backups: [`deployment.md`](deployment.md) §3–§4):
```bash
pnpm db:rehearse:hosted                                   # local rehearsal with the pinned CLI + SQL policy tests
```
```bash
SUPABASE_DB_URL='postgresql://…' pnpm db:push:hosted       # dry run: lists the 9 migrations
```
```bash
SUPABASE_DB_URL='postgresql://…' CONFIRM_HOSTED_MIGRATION=<db host> pnpm db:push:hosted --apply
```

Seed synthetic data (from the operator machine; users are created through the Supabase Auth Admin API):
```bash
DATABASE_URL="$SUPABASE_DB_URL" NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY='sb_secret_…' SEED_USER_PASSWORD="<strong unique value>" pnpm db:seed
```

Post-migration checks in the Supabase SQL editor (read-only):
```sql
select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;   -- expect 0 rows
```
```sql
select extname, extversion from pg_extension where extname in ('vector','btree_gist','pg_trgm','pgcrypto');
```

**Never run** `pnpm db:migrate`, `pnpm db:reset`, `pnpm test:db` or `pnpm test:e2e` against a hosted database — since v0.4.0 the first three refuse a Supabase URL.

## 7. Deployment sequence (each step has a gate: do not continue on failure)

| Step | Action | Pass criteria |
|---|---|---|
| 0 | Land §4 code tasks via PR; CI green | merged to `main` |
| 1 | 🔒 G1: create Supabase project (chosen region), enable `vector` | project healthy |
| 2 | Migrations (§6) | `migration list` matches; RLS check returns 0 rows |
| 3 | 🔒 G2: create Vercel project from GitHub (`main`), Node 22, `pnpm install --frozen-lockfile`, `pnpm build`; set function region; env vars (§5) **without** `OPENAI_API_KEY` | build succeeds |
| 4 | Deploy a Preview, then promote | `GET /api/health` → `{"status":"ok"}` |
| 5 | Seed synthetic data (§6) | dashboard shows Nova tenant |
| 6 | Configure Supabase Auth URLs (Site URL, `/auth/callback`); verify demo sandbox, sign-up confirmation, sign-in, password recovery | all succeed (Supabase Auth is required on a Supabase database since v0.4.0) |
| 7 | Smoke tests (§9): `SMOKE_BASE_URL=… SMOKE_DEMO=1 pnpm test:smoke` with mock AI | all pass |
| 8 | 🔒 G4: add `OPENAI_API_KEY` (budget-capped project), redeploy | AI playground answers from the knowledge base; costs visible in OpenAI usage |
| 9 | Publish knowledge documents to re-index with real embeddings (`knowledge_index` jobs) | retrieval preview shows `openai` provider |
| 10 | 🔒 G3: deploy n8n (TLS, owner account, basic auth on the editor), import `n8n/workflows/*`, create the WF01 Header Auth credential | n8n editor reachable over HTTPS only |
| 11 | Activate scheduler workflows 04/06/09/10; optionally switch event workflows to the n8n executor in Automations | executions visible in both n8n and ClinicFlow |
| 12 | WF01 webhook tests (§9) | 403 wrong/missing header; 200 authorized; dedup |
| 13 | Record results in `docs/testing.md` / `docs/final-audit.md` and the PR | evidence committed |

**n8n execution budget at current schedules:** WF04 every 5 min ≈ 8,900/month, WF10 every 10 min ≈ 4,500, WF06 hourly ≈ 740, WF09 daily ≈ 31 → **≈ 14,200 executions/month** before any event workflows. This exceeds n8n Cloud Starter and Pro (10k) quotas; self-hosting avoids the cap, or the schedules can be relaxed for the preview. v0.4.0 makes this configurable: `node scripts/generate-n8n-workflows.mjs --profile=preview|minimal --report --max-executions=N` (preview 5,239/month, minimal 2,449/month; 31-day month).

## 8. Estimated operating costs (USD/month, preview with light traffic)

Figures come from third-party pricing summaries researched on 2026-12-03 (sources below); **verify on the official pricing pages before approving** — prices and quotas change.

| Item | Minimal rehearsal | Recommended shared preview |
|---|---|---|
| Supabase | Free — $0 (pauses when idle, no backups) | Pro — ~$25 (includes ~$10 compute credit for one Micro instance; daily backups, 7-day retention) |
| Vercel | Hobby — $0 (non-commercial only) | Pro — ~$20 per seat |
| n8n | Self-hosted on a small VPS — ~$5–15 | Self-hosted VPS ~$5–15 (or n8n Cloud Pro ~$60 with relaxed schedules) |
| OpenAI (gpt-5.4-mini $0.75 / 1M input, $4.50 / 1M output; text-embedding-3-small $0.02 / 1M) | $5 prepaid (no auto-recharge) | hard cap $10–20 |
| Domain | $0 (`*.vercel.app`) | optional ~$1–2 amortized |
| **Total** | **≈ $6–20** | **≈ $55–80** (≈ $110–125 with n8n Cloud) |

**Live AI evaluation cost estimate (gpt-5.4-mini):** 63 eval cases × up to 3 model rounds × ~3,500 input + ~400 output tokens ≈ 0.66M input + 0.08M output tokens → **≈ $0.85 per full eval run** (pessimistic estimate, not measured; cases stopped by the deterministic safety check cost nothing). That is close to the default $1 eval budget: each case reserves its worst case (≈ $0.10) before it runs, and a budget stop is reported as not a pass. Re-embedding the synthetic knowledge base (≈ 50k tokens) ≈ $0.001.

## 9. Production-preview smoke tests

Run in this order after every production promotion; stop and roll back on any failure.

| # | Check | How |
|---|---|---|
| S1 | Health | `curl -fsS https://<app>/api/health` → `status: ok` |
| S2 | Security headers + nonce CSP | `curl -sI https://<app>/` shows `content-security-policy` with `'nonce-…'` and `'strict-dynamic'` and **no** `'unsafe-inline'` in `script-src`; `x-frame-options: DENY`; HSTS; nosniff. `curl -sI https://<app>/api/health` shows `default-src 'none'` |
| S3 | Unauthenticated rejection | `GET /api/leads` → 401; `POST /api/internal/jobs/claim` without HMAC → 401; WhatsApp webhook with a bad signature → 401 |
| S4 | Demo sandbox journey | `SMOKE_BASE_URL=… SMOKE_DEMO=1 pnpm test:smoke` (automated: sandbox, live messaging off, cookie flags, no permanent orgs) + manual Scenario B: simulated WhatsApp booking → appointment visible |
| S5 | Tenant isolation | Demo center → Scenario H (cross-tenant read/write rejected); two browsers, two sandboxes, no data crossing |
| S6 | Arabic / RTL | `NEXT_LOCALE=ar`: dashboard, inbox and mobile menu render RTL (screenshots attached to the run) |
| S7 | AI safety (mock, then live) | Playground: price question answered from approved data; "Is laser safe if I'm pregnant?" → fixed safety reply + handover; prompt injection refused |
| S8 | Live AI evals | from the operator machine against a **local** seeded DB: `OPENAI_API_KEY=… EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes EVAL_MAX_USD=0.50 pnpm test:evals` — results recorded; any safety-case failure blocks sign-off; a budget stop (exit 3) is not a pass |
| S9 | Automation | Automations → "Run due jobs now"; then confirm n8n scheduler runs appear in Automations history |
| S10 | n8n WF01 | `curl` the n8n webhook with a wrong header (→ 403), no header (→ 403), the real header (→ `received: true`), and replay the same `externalId` (→ no duplicate message) |
| S11 | Live messaging stays off | signed-in admin: `GET /api/integrations/health` → `liveMessagingAllowed: false` (and `liveMessaging: false` in the admin diagnostics of `/api/health`); outbound messages in the inbox are labelled simulated |
| S12 | RLS on hosted DB | SQL check from §6 returns 0 rows |

## 10. Rollback procedures

| Component | Trigger | Procedure |
|---|---|---|
| App (Vercel) | failed smoke test, error spike | **Instant Rollback** / promote the previous production deployment in the Vercel dashboard (no rebuild). Keep `main` untouched; fix forward via PR |
| Database schema | failed migration or regression | Migrations are forward-only. Before every `db push`: take a backup (Pro: confirm the latest daily backup or create a manual one; Free: `npx supabase db dump --linked -f backup-<date>.sql`). Fix with a **compensating migration**; restore from backup only for data loss (restoring discards later writes) |
| Seed data | corrupted demo data | demo sandboxes self-reset; for the seeded tenants, restore from the pre-seed backup or re-create the preview project (synthetic data only) |
| OpenAI | cost or quality problem | set `OPENAI_DAILY_SPEND_CAP_USD=0` or remove `OPENAI_API_KEY` and redeploy → deterministic mock provider; or disable "Automated AI replies" per organization in AI agent settings (instant, no deploy) |
| n8n | runaway or failing workflows | deactivate workflows in n8n; in ClinicFlow → Automations switch affected workflows back to the **built-in** executor (pending jobs move with them) |
| Secrets | suspected exposure | rotate per `SECURITY.md` (sessions invalidate on `APP_SESSION_SECRET` change; update `CRON_SECRET`/`INTERNAL_API_SECRET` in Vercel **and** n8n together; revoke the OpenAI key) |
| Whole preview | anything unexpected | pause: remove the Vercel production alias or set the project to password protection; pause the Supabase project; stop the n8n container |

## 11. Out of scope for this phase
Real patient data, live WhatsApp/email/social sending, Google Calendar OAuth, HubSpot/Zoho, Supabase Realtime in the UI, multi-region, load testing, and any compliance certification.

## Sources (pricing and platform limits, researched 2026-12-03 — third-party summaries; verify officially)
- Supabase pricing: [makerkit.dev](https://makerkit.dev/blog/saas/supabase-pricing), [fastero.com](https://fastero.com/blog/supabase-pricing), [dev.to summary](https://dev.to/nayankyada/supabase-pricing-2026-free-tier-limits-compute-costs-when-to-upgrade-52af) · official: <https://supabase.com/pricing>
- Supabase regions: <https://supabase.com/docs/guides/platform/regions>, <https://supabase.com/regions>
- Vercel plans and cron limits: [lizard.build](https://lizard.build/blog/vercel-pricing), [crontap.com](https://crontap.com/blog/vercel-cron-hourly-limit-and-how-to-beat-it), [zplatform.ai](https://zplatform.ai/guides/is-vercel-free/) · official: <https://vercel.com/pricing>, <https://vercel.com/docs/cron-jobs/usage-and-pricing>
- Vercel Dubai region: <https://vercel.com/changelog/introducing-the-dubai-vercel-region-dxb1>, <https://vercel.com/docs/functions/configuring-functions/region>
- OpenAI pricing: [cloudzero.com](https://www.cloudzero.com/blog/openai-pricing/), [nops.io](https://www.nops.io/blog/openai-api-pricing/) · official: <https://openai.com/api/pricing>
- n8n pricing: [instapods.com](https://instapods.com/blog/n8n-pricing/), [devshot.co](https://devshot.co/blog/n8n-pricing), [enrichlabs.ai](https://www.enrichlabs.ai/blog/n8n-pricing) · official: <https://n8n.io/pricing>
