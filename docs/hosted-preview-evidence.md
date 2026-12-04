# Hosted preview — verified deployment evidence (v0.5.0, mock AI)

> Recorded on 2026-12-03 (UTC) against the live production deployment. Everything below was observed directly; anything not observed is marked as such. No secret value appears in this document.

## 1. What is deployed

| Item | Value |
|---|---|
| Public URL | https://clinicflow-ai-azure.vercel.app (`clinicflow-ai.vercel.app` was already taken) |
| Source | `main` @ `f42948fdb37ffc393a9f7dbf85f98c878ba1586a` (merge of PR #3, v0.5.0) |
| Vercel deployment | `dpl_BmUhEob1PdndtoJTZMgQr6mYJsqS`, target `production`, state `READY` at 2026-12-03 13:56:39 UTC |
| Vercel plan / region | Hobby, `*.vercel.app` domain, functions in **`fra1` (Frankfurt)** |
| Function runtime | **Node.js 26.x** (see §8, limitation 1) |
| Database / auth | Supabase **Free**, project `clinicflow-preview` (ref `swprqplukuqwvbarpnjs`), PostgreSQL + pgvector |
| Mode | `APP_MODE=demo`, `DEMO_MODE=true`, `LIVE_MESSAGING_ENABLED=false`, `REAL_PATIENT_DATA_ENABLED=false`, `EMAIL_PROVIDER=mock` |
| AI | **mock provider**. `OPENAI_API_KEY` and `LIVE_AI_ORGANIZATION_IDS` are **not set**. |
| CI for the deployed commit | GitHub Actions run `47106828491` on `main`: all 3 jobs succeeded |

**Redeployment after the evidence merge (PR #4):** `main` @ `efb8206a766a65306f2a2f51cadbfbd83daf067f` was deployed automatically as `dpl_E4hKqg3Wm7kQuBdaW4yaaTQzXBuZ` (production, `fra1`, READY). Post-merge CI run `47147967532` succeeded, `/api/health` returned 200, and the remote smoke suite passed **12/12** (24.3 s) against it. The application code is unchanged from `f42948f`, so the live QA results below apply.

Earlier deployments in the same project (kept for rollback history):
- `dpl_ETitwBuAFGdnN99xCAE91DrihzoZ` — the first build, in the default region `iad1`.
- `dpl_BjXa25VWUVtTqduvECzmPdtdXLjH` — `fra1`, demo creation failed. Supabase rejected the stored server key with `UNAUTHORIZED_INVALID_API_KEY`. The owner generated a new secret key and replaced it in Vercel; no code change was needed.

## 2. Environment variables (names only)

There are 20 Production variables.

- **6 sensitive, Production only:**
  - `DATABASE_URL` (Supabase pooler)
  - `SUPABASE_SECRET_KEY`
  - `APP_SESSION_SECRET`
  - `CRON_SECRET`
  - `INTERNAL_API_SECRET`
  - `INTEGRATION_ENCRYPTION_KEY`
- **14 plain:**
  - `APP_MODE`, `DEMO_MODE`
  - `LIVE_MESSAGING_ENABLED`, `REAL_PATIENT_DATA_ENABLED`
  - `DATABASE_POOL_MAX` (= 2), `EMAIL_PROVIDER`
  - `OPENAI_MODEL` (= `gpt-5.4-mini`, inert without a key), `OPENAI_EMBEDDING_MODEL`, `OPENAI_DAILY_SPEND_CAP_USD` (= 0.5)
  - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
  - `NEXT_PUBLIC_APP_URL`, `WIDGET_ALLOWED_ORIGINS`
  - `GITHUB_REPOSITORY_URL`

`OPENAI_API_KEY` and `LIVE_AI_ORGANIZATION_IDS` are absent. Supabase Auth: Site URL `https://clinicflow-ai-azure.vercel.app`, redirect URL `https://clinicflow-ai-azure.vercel.app/auth/callback`.

## 3. Database

- **Migrations:** 10/10 applied, recorded under their file versions `20261202000100` … `20261204000100`.
  - Applied through the Supabase management API.
  - Their recorded versions were then aligned to the file names (the equivalent of `supabase migration repair`).
  - The applied SQL was checked byte-for-byte (MD5) against the repository files.
  - No seed was run, and neither the local shim nor `db:reset` was used against the hosted database.
- **Schema fingerprint:** tables, columns, constraints, indexes and policies match a local database built from the same migrations.
- **RLS:**
  - All 55 `public` tables have RLS **enabled and forced**, with 127 policies.
  - The `anon` role has 0 table privileges.
  - The `private` schema is not reachable by API roles.
  - The Supabase-managed `auth` schema was not modified.
- **Advisors:**
  - WARN: the `vector`, `btree_gist` and `pg_trgm` extensions are installed in `public` (see §8).
  - INFO: "RLS enabled, no policy" on `widget_sessions`, `ai_spend_days` and `ai_spend_reservations`. These tables are intentionally deny-all for API roles and are reached only by server code.

## 4. Remote smoke suite — 12/12 passed

`SMOKE_BASE_URL=https://clinicflow-ai-azure.vercel.app SMOKE_DEMO=1 pnpm test:smoke` passed **12/12 in 23.6 s**.

Desktop project:
- health
- landing CSP and headers
- Arabic RTL
- login/register pages
- protected pages redirect
- machine endpoints reject unauthenticated callers
- `/dev/*` hidden
- robots, sitemap and noindex
- demo sandbox (demo mode, messaging off, secure cookie)

Mobile project:
- health
- landing
- Arabic RTL

## 5. Live QA — 21/21 passed, 0 browser console errors

Run with Playwright (Chromium) against the production URL on 2026-12-03 at about 14:38 UTC. The raw results are in [`screenshots/hosted/results.json`](screenshots/hosted/results.json). All data is synthetic.

| # | Check | Observed result |
|---|---|---|
| 1 | Public landing page | 200, hero heading rendered |
| 2 | `/api/health` anonymous | 200 `{"status":"ok"}`, no diagnostics disclosed |
| 18 | Security headers | CSP with per-request nonce and `frame-ancestors 'none'`; HSTS `max-age=63072000; includeSubDomains; preload`; `nosniff`; `strict-origin-when-cross-origin`; `X-Frame-Options: DENY` |
| 3 | Demo sandbox creation | ready in 3.2 s |
| 4 | Dashboard | "Isolated demo workspace" banner, synthetic data |
| 17 | Session cookie | `cf_session` `HttpOnly`, `Secure`, `SameSite=Lax` |
| 19 | Mode (admin diagnostics) | `appMode=demo`, `demoMode=true`, `liveMessaging=false`, **`aiProvider=mock`**, `whatsapp=simulator`, `n8n=not-configured` |
| 5 | CRM | lead created (`L-000201`), pipeline board |
| 19.5 | AI agent playground | badge "Provider: mock (deterministic, demo mode)"; price answered from the approved knowledge base |
| 7 | WhatsApp simulator | booking confirmed only after the customer's "YES", reference `A-000121`; visible in the inbox |
| 8 | Staff booking | appointment created from the staff UI |
| 9 | Reschedule | succeeded |
| 10 | Human handover | clinical question handed to staff, staff reply sent |
| 11 | Automations | reminder job SUCCEEDED; injected failure retried to SUCCEEDED; 5 concurrent bookings of one slot → exactly 1 succeeded |
| 15 | Tenant isolation (in-app RLS probe) | other tenants' leads visible = 0; cross-tenant write rejected by RLS |
| 12 | Analytics | rendered |
| 6 | Website chat widget | answered with approved prices |
| 13 | Arabic | `lang=ar`, `dir=rtl`, switched back to LTR |
| 14 | Mobile (Pixel 7) | no horizontal overflow; Arabic navigation menu opens |
| 15.5 | Second sandbox B | searching for sandbox A's lead returns 0 rows; opening sandbox A's appointment URL renders "Page not found" |
| 20 | Integrations page | every provider shown as simulated, demo or mock |

## 6. Sandbox expiry and cleanup (verified on the live database)

| Step | Result |
|---|---|
| TTL at creation | `demo_sessions.expires_at − created_at` = **4.00 h** for every sandbox; AI request limit 60 |
| Forced expiry | `demo_expires_at` of two QA sandboxes (the smoke sandbox and sandbox A) set to 1 minute in the past via SQL. Sandbox B was left untouched. |
| Expired session, before cleanup | `/dashboard` no longer opens the workspace; the user is sent to `/onboarding` (screenshot 16). `/api/leads` → **403**. `/api/health` → no diagnostics. Onboarding refuses demo users server-side ("Demo visitors cannot create organizations"). |
| Cleanup trigger | a new visitor's `POST /api/demo/session` → 201; this runs `cleanupExpiredDemos()` first |
| After cleanup | expired orgs 0, their `demo_sessions` 0, leads 0, appointments 0, their auth users **0** (deleted through the Auth Admin API). Sandbox B still present. `auth.users` went from 24 to 16 (−16 deleted, +8 for the new sandbox). Orphaned auth users: 0. |
| Expired session, after cleanup | `/dashboard` → `/login`; `/api/leads` → **401** |

**First scheduled cleanup (2026-12-04): strong indirect evidence; the cron request itself was not observed.** The evidence below comes from the Supabase edge logs (Auth Admin API calls made by the app, user ids masked) and from database state.

| Time (UTC) | Supabase Auth Admin API calls | Interpretation |
|---|---|---|
| 2026-12-03 20:29 | 32 user deletions, then 8 user creations | a sandbox was launched; it cleaned up 4 expired sandboxes first |
| 2026-12-03 20:32 | 16 user creations | 2 sandboxes launched |
| 2026-12-03 22:58 | 16 deletions, then 8 creations | a sandbox was launched; it cleaned up 2 expired sandboxes first |
| **2026-12-04 03:41:04–03:41:07** | **32 deletions, no creations** | **4 expired sandboxes cleaned up with no sandbox launch.** The only other caller of the cleanup is `/api/internal/scheduler`, which requires `CRON_SECRET`, and the cron is scheduled at 03:17 (Hobby: any time in the 03:00 hour). No n8n or other scheduler was configured. |

Database at 09:59 UTC: 0 organizations, 0 `demo_sessions`, 0 `auth.users`, 0 orphaned users. No jobs remain from the 03:00 hour: the scheduler enqueues jobs for the existing organizations before it runs cleanup, so those jobs were deleted with the expired organizations.

**Not verified:** the Vercel request log line for the cron call. Hobby keeps runtime logs for 1 hour, and the logs were only queried at about 10:00 UTC. Recording the date and outcome of every scheduled run would need log retention beyond 1 hour, or a persisted scheduler-run record.

## 7. Screenshots (`docs/screenshots/hosted/`, production, 2× scale)

| File | Shows |
|---|---|
| `01-landing.png` | public landing page |
| `04-dashboard.png` | sandbox dashboard |
| `05-crm-leads.png`, `05-crm-pipeline.png` | CRM list and pipeline |
| `06-website-chatbot.png` | website widget |
| `07-whatsapp-simulator.png`, `07-inbox-conversation.png` | simulator booking and the resulting inbox thread |
| `08-appointment-booked.png`, `09-appointment-rescheduled.png` | staff booking and reschedule |
| `10-handover-queue.png`, `10-handover-reply.png` | human handover |
| `11-demo-scenarios.png`, `11-automations.png` | automation runs |
| `12-analytics.png` | analytics |
| `13-dashboard-arabic-rtl.png`, `13-pipeline-arabic-rtl.png` | Arabic RTL |
| `14-mobile-dashboard.png`, `14-mobile-inbox.png`, `14-mobile-menu-arabic.png` | mobile layouts |
| `15-tenant-b-cannot-open-a-appointment.png` | tenant isolation |
| `16-expired-sandbox-session-rejected.png` | expired sandbox no longer opens the workspace |
| `19-ai-agent-mock.png` | mock AI provider badge |
| `20-integrations.png` | integrations, all simulated |

## 8. Known limitations of this preview

1. **Node.js 26.x at runtime.**
   - Vercel picks the runtime from `package.json` `"engines": {"node": ">=22"}`, which overrides the project's Node 22.x setting, so functions run on Node 26.
   - The full smoke suite and live QA pass on it. CI tests on Node 22.
   - Kept as a documented limitation. Pinning `engines` to `22.x` is the fix if a compatibility problem appears.
2. **Extensions in `public`.** `vector`, `btree_gist` and `pg_trgm` live in `public` (Supabase advisor WARN). Moving them is a schema change and is deferred.
3. **Preview deployments.**
   - Sensitive variables are set for **Production only**, so preview deployments cannot run the database paths.
   - Preview URLs are behind Vercel Authentication (standard protection); the production `*.vercel.app` domain is public.
4. **Scheduler cron.** It is registered daily at 03:17 UTC (Hobby allows at most daily, at any time within the hour). On 2026-12-04, a cleanup with no sandbox launch ran at **03:41 UTC**, which strongly indicates the first cron run (§6). The Vercel request log for that run was not retained (Hobby keeps 1 hour), so the cron call itself was not directly observed. Expired sandboxes are also removed on every new sandbox creation (verified, §6).
5. **Supabase Auth email sign-up and password recovery** are not live-tested. The built-in Supabase mailer only reaches team addresses, about 2 per hour. Demo sandboxes use the app's own session and were fully tested.
6. **External integrations** (WhatsApp, email, calendar, external CRM, Instagram/Facebook, n8n, OpenAI) are **simulated or mock only**; no message leaves the platform.
7. **Free-tier behaviour.**
   - The Supabase Free project pauses after about a week of low activity; data is kept, and the owner resumes it from the dashboard.
   - Vercel Hobby is for personal, non-commercial use.
8. **Expired-session UX.** Between expiry and cleanup, an expired sandbox user is sent to the onboarding form instead of a "sandbox expired" page. Submitting it is refused server-side, and no tenant data is reachable.
9. **Cross-tenant URL.** Opening another tenant's record URL returns an HTTP 200 shell that renders "Page not found", not an HTTP 404 status. No data is disclosed.

## 9. Costs (confirmed)

| Service | Plan | Cost |
|---|---|---|
| Supabase | Free | $0 |
| Vercel | Hobby (`*.vercel.app`) | $0 |
| OpenAI | not used (no key configured) | $0 |
| Domain, add-ons | none | $0 |

## 10. Rollback

See [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md) §11. The short version:
- **App:** Vercel → project `clinicflow-ai` → Deployments → choose a previous READY production deployment → ⋯ → **Instant Rollback**. Fix forward with a PR to `main`.
- **Take the preview offline:**
  - In Vercel, Settings → Deployment Protection → protect production, or remove the `clinicflow-ai-azure.vercel.app` domain.
  - In Supabase, project `clinicflow-preview` → **Pause project**.
- **Secrets:**
  - Rotate `SUPABASE_SECRET_KEY` in Supabase → Project Settings → API Keys, then replace it in Vercel → Settings → Environment Variables (Production) and redeploy.
  - A new `APP_SESSION_SECRET` signs everyone out.
- **Schema:** migrations are forward-only. Fix with a compensating migration through the guarded `pnpm db:push:hosted` flow.
