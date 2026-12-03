# Testing

All automated tests use synthetic data and mock providers — no paid API calls. Results below are from the v0.5.0 run on **2026-12-03** (PR #3: hosted-preview preparation, session security, `gpt-5.4-mini` migration). The rows for build without env, hosted-tooling refusals, n8n, dependency audit and secret scan are carried over from the v0.4.0 run (PR #2) and were not repeated. The runs were in the build container (Node 22.23.5, PostgreSQL 16 + pgvector, Chromium via Playwright 1.63; n8n 2.49.9 on Node 24.23.0). Raw output was kept outside the repository; the counts below are copied from it.

| Suite | Command | Scope | Result |
|---|---|---|---|
| Lint | `pnpm lint` | ESLint (next/core-web-vitals, typescript), `no-explicit-any` as error | ✅ 0 problems |
| Types | `pnpm typecheck` | `tsc --noEmit`, strict + `noUncheckedIndexedAccess` | ✅ 0 errors |
| Unit + security | `pnpm test` | 13 files: **v0.5.0: verified pricing registry (gpt-5.4-mini and text-embedding-3-small rates, verification dates and sources), deprecated `gpt-5-mini` and unpriced models rejected, uncached-input and per-attempt reservations, reasoning tokens counted once, $0.50 default cap, $1 eval default, live-access decision (key + allowlist, demo sandboxes refused) and allowlist parsing**, atomic spend-ledger bounds and fail-closed pricing, live-eval per-case upper bound and budget, deployment safety switches (incl. the session secret required on a hosted database), database target classifier, hosted-tooling policy, identity backend selection, synthetic-identity check, redirect sanitizer, TLS default, deployment-wide AI spend cap, live-eval gate and budget, n8n schedule profiles/calculator**, scoring, availability/timezones, messaging policy, AI safety + intents + schema + booking-claim guard, utilities, webhook signatures/challenge/parser, AES-GCM, timing-safe compare, SSRF, machine auth replay window, log redaction, **CSP builder (nonce, strict-dynamic, no unsafe-inline, nonce/origin validation)**, **i18n catalogs (identical EN/AR key sets, placeholders and rich-text tags, no untranslated Arabic values)** | ✅ **190/190** |
| SQL policy | `pnpm test:db` | RLS on every public table; cross-tenant read/update/insert/link denial; forged org IDs; secret column privilege; role limits; exclusion constraint; append-only audit; uniqueness | ✅ **5/5 files** (incl. the AI spend ledger being service-role only and the knowledge embedding-space constraint) |
| Integration (DB) | `pnpm test:integration` | Concurrent booking, idempotency, atomic reschedule, WhatsApp → AI → YES → booking journey, webhook dedup, handover lock, urgent guidance, opt-out, prompt injection, cross-tenant knowledge, queue claims/backoff/dead-letter/leases, RLS through the data layer, tenant-scoped retrieval, local auth, retention purge, **Supabase Auth Admin API identity path against a stub GoTrue server (sandbox users created/deleted only via the API, deletion after commit, real accounts kept, compensation on failure, wrong key rejected)**, **deployment-wide spend ledger: 10 parallel live turns under a cap that fits 4, 40 parallel reservations, shared response/embedding budget, multi-round refusal, release/uncertain/expired reconciliation, unpriced model fails closed**, **hosted Supabase behind a local alias refused by db tooling and the local-shim identity backend**, **demo isolation, expiry, AI quota**, **operator live spend check with a fake provider (parallel requests under a tiny cap, ledger vs reported usage, over-bound report caught, unpriced model refused)**, **v0.5.0: spend figures recomputed for gpt-5.4-mini; deprecated gpt-5-mini fails closed with no reservation and no fallback; embedding spaces (no cross-space match, stale detection, idempotent re-index jobs, constraint); live AI only for the allowlisted non-demo organization, demo sandboxes answered by the mock with no reservation, everything on the mock without a key; concurrent booking over three rounds** | ✅ **52/52** (12 files) |
| AI evals | `pnpm db:reset && pnpm test:evals` | 63 cases (EN/AR) + global invariants | ✅ **63/63** (mock provider) |
| Build | `pnpm build` | Next.js production build (all pages dynamic; `proxy.ts` registered) | ✅ |
| E2E | `pnpm test:e2e` | See below | ✅ **72/72 (2.1 min)** |
| Smoke (deployment) | `SMOKE_BASE_URL=http://localhost:3200 SMOKE_DEMO=1 pnpm test:smoke` | Non-destructive HTTP-only checks for a deployed preview, run against a local production build | ✅ **12/12** |
| **Smoke (live hosted preview)** | `SMOKE_BASE_URL=https://clinicflow-ai-azure.vercel.app SMOKE_DEMO=1 pnpm test:smoke` | Same suite against the production deployment `dpl_BmUhEob1PdndtoJTZMgQr6mYJsqS` (Vercel `fra1`, Node 26.x runtime, Supabase Free), 2026-12-03 | ✅ **12/12 (23.6 s)** |
| **Live QA (hosted preview)** | Playwright script run by the operator (not in the repo) | 21 checks: sandbox, CRM, mock AI, WhatsApp simulator booking, staff booking/reschedule, handover, automations incl. concurrency, analytics, widget, EN/AR RTL, mobile, cookies, headers, tenant isolation, integrations; plus forced sandbox expiry and cleanup on the live DB | ✅ **21/21, 0 console errors**; cleanup verified — see [`hosted-preview-evidence.md`](hosted-preview-evidence.md) |
| Hosted migration rehearsal | `pnpm db:rehearse:hosted` | Supabase CLI 3.2.0 `db push` into a disposable local DB (shim stands in for Supabase's auth schema), recorded versions 10/10, idempotent second dry run, then the SQL policy tests | ✅ **10/10 migrations, 5/5 SQL files** |
| Hosted-tooling refusals | `DATABASE_URL=<*.pooler.supabase.com> pnpm tsx scripts/db.ts <cmd>` etc. | migrate/reset/test/seed refused for Supabase; reset refused for another remote host; `db:push:hosted` refuses localhost and `--apply` without confirmation; live evals refused without `EVAL_LIVE_CONFIRM` | ✅ all refused (exit 2) |
| Build without env | `env -i PATH=… pnpm build` (no `.env.local`) | Vercel-like build with no variables/secrets | ✅ |
| n8n structure | `N8N_NODES_BASE=… node scripts/validate-n8n-workflows.mjs` | Node types/versions exist in n8n-nodes-base, connections valid (regenerated `standard` profile) | ✅ **12/12** |
| n8n schedule budget | `node scripts/generate-n8n-workflows.mjs --profile=<p> --report --max-executions=N` | standard 14,167 · preview 5,239 · minimal 2,449 scheduler executions/month; preview correctly fails a 2,500 quota | ✅ |
| n8n WF01 end to end | `node scripts/n8n-local-verify.mjs` | Header-auth webhook in a real local n8n → signed internal API → ClinicFlow pipeline | ✅ **8/8 checks** (see `n8n/README.md`) |
| Dependency audit | `pnpm audit --prod` | Production dependencies | ✅ no known vulnerabilities |
| Secret scan | `gitleaks detect` (8.24.3, full history) | Default rules + `.gitleaks.toml` exact-match allowlist for synthetic identifiers | ✅ no leaks (a planted fake token is still detected) |

### E2E coverage (Playwright, production build, isolated database)
- **setup** — one authenticated session shared by the specs (keeps the suite under the production login rate limits instead of weakening them).
- **Desktop journeys** — landing/SEO; unauthenticated API/webhook/internal rejection; security headers incl. nonce CSP; demo → simulated WhatsApp booking → inbox → appointment; clinical handover → human reply; scenarios E–H; lead create + pipeline move; book/reschedule/cancel; retrieval + playground; dead-letter retry; Arabic switch; viewer 403; widget → WEBSITE lead; register → verify → onboarding.
- **Arabic / RTL + accessibility (44 tests)** — 22 routes (2 public + 20 dashboard pages/tabs) × EN and AR: `lang`/`dir`, an `h1` (Arabic script in AR), no horizontal overflow, no console errors (so no CSP violations), and an **axe-core WCAG 2.1 A/AA scan with zero serious/critical violations**.
- **Arabic notifications** — the bell menu keeps each notification's original title and body under the translated category heading.
- **CSP** — every `<script>` carries the per-request nonce and nonces differ per request; a parser-inserted inline script injected into the served HTML (stored-XSS simulation) is blocked and reported.
- **Charts (EN + AR)** — Recharts tooltips appear on hover (dashboard trend + status, analytics trend); the visual chart stays `aria-hidden` and nothing inside it is focusable (60-step Tab walk); the keyboard-accessible table toggle still works.
- **Mobile (Pixel 7)** — EN drawer + inbox without overflow; AR: drawer anchored to the right edge, 9 routes with Arabic headings and no overflow; chart tooltip responds to touch in EN and AR.

Additional manual probes (scripts kept outside the repo): 24 routes × {EN, AR} × {desktop 1366 px, mobile 412 px} with no overflow/console errors, and the axe scan repeated in **dark mode** (0 serious/critical).

### Automation executor policy (unreleased, 2026-12-03)
Run in the session container (Node 22, PostgreSQL 16 + pgvector 0.6.0, Chromium via Playwright 1.63) on the branch that adds the executor policy:

| Suite | Result |
|---|---|
| `pnpm lint`, `pnpm typecheck` | ✅ 0 problems / 0 errors |
| `pnpm test` | ✅ **219/219** (14 files; `tests/unit/executor-policy.test.ts` adds the policy, WF01, `effectiveExecutor` and the classification of all 12 generated n8n workflows by endpoint) |
| `pnpm test:db` | ✅ **6/6 files** (`05_automation_executor_policy.sql`: trigger under service role and under an OWNER's RLS context; legacy row switch-back) |
| `pnpm test:integration` | ✅ **66/66** (13 files; `automation-executor-policy.test.ts`: 14 route-level tests through the real PATCH and retry handlers; with the API guard removed, 6 of them fail; without the `retryJob` re-stamp, the retry test fails) |
| `pnpm build` | ✅ |
| `pnpm test:e2e` | ✅ **73/73** (new: executor selector disables n8n for WF04/WF01, enables it for WF02; API returns 422) |
| n8n | ✅ `validate-n8n-workflows.mjs` **12/12** against `n8n-nodes-base@2.49.9`; regenerating the JSON produces no diff |
| `pnpm db:types` | ✅ no change (the migration adds only a trigger) |

Not run for this change: AI evals (no AI code changed), the hosted migration rehearsal (needs the pinned Supabase CLI), and anything against the hosted database.

### v0.5.0 additional checks
| Check | Command | Result |
|---|---|---|
| Spend check, fake provider | `pnpm ai:spend-check --fake` | ✅ `gpt-5.4-mini`, cap 5,000 micro-USD, bound 1,422 per request: 3 sent, 5 refused, all eight checks true |
| Spend check with the deprecated model | `OPENAI_MODEL=gpt-5-mini pnpm ai:spend-check --fake` | ✅ refused before anything is sent (exit 2) |
| Knowledge retrieval, mock | `pnpm kb:verify` | ✅ hit rate 0.78 ≥ 0.6 (mock threshold), 0 stale documents, no draft leaked. The OpenAI run (threshold 0.8, vector-only) is pending a key |
| Reservation figures | measured on the seeded Nova tenant | first round $0.0140; worst-case 4-round turn $0.0994 (eval per-case bound) |

**Not run:** any request to OpenAI (no key in this environment), any Supabase, Vercel or n8n deployment, Supabase Auth email flows.

### v0.5.0 defects found while testing
- `tests/integration/booking.test.ts` failed once in a full run: a raw PostgreSQL `deadlock detected` (40P01) instead of `SLOT_UNAVAILABLE` when five bookings for one slot ran concurrently. This is a real race. Concurrent writers to the exclusion constraint can wait on each other's uncommitted row, and PostgreSQL then aborts one with a deadlock instead of an exclusion violation. Fixed in `features/appointments/service.ts`: both outcomes inside the booking/reschedule savepoint map to `SLOT_UNAVAILABLE`. The test now runs three rounds of six concurrent bookings. The race is timing-dependent, so the strengthened test does not reproduce it on every run.

- PR #3 review (Codex) findings were confirmed by new integration tests, which failed before the fixes and pass after them:
  - the live-access lookup bypassed RLS;
  - a mock → OpenAI → mock → OpenAI switch could never rebuild the index again (reused dedup key);
  - the spend check could pass vacuously when every admitted call failed or reported no usage.

### v0.4.0 defects and gaps found while testing
- Docs listed `OPENAI_ORG_DAILY_BUDGET` as an enforced per-org cap; nothing reads it (per-org budgets live in `ai_configurations`). Documented as unused; the new deployment-wide cap is `OPENAI_DAILY_SPEND_CAP_USD`.
- Expired demo sandboxes stayed reachable until the cleanup job ran, and demo visitors could create permanent organizations through onboarding — both closed (the latter is asserted by the smoke suite).
- The `postgres` driver connects without TLS unless `sslmode` is in the URL — non-local hosts now default to `require`.
- Supabase CLI behaviour confirmed locally: a failing migration file is rolled back entirely and not recorded; earlier files in the same push stay applied.

### PR #2 review fixes (2026-12-03)
Codex flagged two P2 issues; both reproduced first, then fixed:
- **Concurrent live AI calls exceeded the daily cap.** `tests/integration/ai-spend-concurrency.test.ts` sends 10 parallel live turns under a $0.01 cap that fits 4 worst-case requests. On the unfixed code, **10/10 reached the provider**. With the atomic ledger, ≤4 are sent and committed spend stays ≤ the cap.
  - Further tests: 40 parallel reservations admit exactly ⌊cap/cost⌋ = 6; responses and embeddings share one budget across tenants; release on 4xx; `UNCERTAIN` on timeout/5xx; abandoned reservations expire charged and settle late; a third tool round that does not fit is refused before it is sent; unpriced models fail closed.
- **Live eval budget.** On the unfixed `EvalBudget`, the first case was admitted under any cap, and a $0.007 case was admitted after a $0.004 case under a $0.01 cap. Both are now unit-tested: variable costs, a 1 micro-USD budget, multi-round bounds, missing pricing.
  - Offline runs of the live runner with a dummy key, which sent nothing: an unpriced model exits 2 before any case; `EVAL_MAX_USD=0.000001` rejects all 63 cases and exits 3.
- **Audit findings (fixed and tested).** Both gaps reproduced on the unfixed code:
  - A hosted project behind a local-looking alias (tunnel, hosts-file name, CNAME) was not caught by URL checks. `db:reset` exited 0 against a database carrying GoTrue's `auth.schema_migrations`, and the local-shim backend wrote `auth.users` there.
  - Demo sandbox playground turns did not count against the demo AI quota, and a sandbox reset refilled it.

### v0.5.0 preparation (2026-12-03, after the v0.4.0 merge)
- **Session secret on a hosted database.** In demo mode, a missing `APP_SESSION_SECRET` fell back to the published dev-only secret even when `DATABASE_URL` pointed at Supabase, so sessions on a hosted preview could have been forged. `tests/unit/deployment-safety.test.ts` failed on the unfixed code (2 of 3 new tests) and passes after: the fallback is now used only against a local database, and a hosted database needs a secret of at least 32 characters.
- **`pnpm ai:spend-check`** (operator tool for checking the spend controls against the real API). Verified offline:
  - `--fake` against the local database: 8 parallel requests, 3 sent and 5 refused under a $0.002 cap, all 6 checks passed;
  - it refuses a Supabase URL, an unpriced model, and live mode without `LIVE_SPEND_CHECK_CONFIRM=yes` (exit 2).
  - **The live run against OpenAI has not been performed** (no key in this environment).
- Full local re-run after these changes: lint 0 problems, typecheck 0 errors, unit 178/178, integration 40/40, SQL 4/4, build ✅, E2E 72/72 (2.1 min).
- **Demo sandbox footprint:** about 0.86 MB of database growth per sandbox (10 sandboxes created and cleaned up locally), used for the Supabase Free sizing in `docs/hosted-preview-v0.5.0.md`.

### Continuous integration (GitHub Actions)
Workflow `.github/workflows/ci.yml` — jobs *Lint, typecheck, unit tests*; *DB policy, integration, AI evals, build, E2E* (since v0.4.0 also the hosted-migration rehearsal and the smoke suite against the CI production build); *Dependency audit & secret scan*. Triggers: push to `main`, `claude/**`, `feat/**`; `pull_request`; `workflow_dispatch`.
- Actions are pinned by commit SHA. Every SHA was verified with `git ls-remote` against the upstream tag (the original v4-era pins all matched) and then upgraded to Node 24 releases at least two weeks old: checkout v7.0.1, setup-node v7.1.0, upload-artifact v7.0.2, pnpm/action-setup v6.1.1, gitleaks-action v3.0.0. `actionlint` 1.7.7: no issues.
- Recorded runs: `main` @ `f630445` — all 3 jobs ✅ (run 46935111525); dev branch @ `2362f92` — all 3 jobs ✅ (run 46946660645).
- **v0.4.0 release:** PR #2 head `55be63d` — all 3 jobs ✅; merged to `main` as merge commit `499a3ad`. Post-merge: `main` @ `499a3ad` — all 3 jobs ✅ (run 47096064634); dev branch @ `499a3ad` — all 3 jobs ✅ (run 47096105662).
- Earlier "0 workflows" observation: GitHub registered the workflow after `main` was pushed; subsequent pushes triggered runs (sometimes with a delay; superseded runs are cancelled by the concurrency group).
- A manual (`workflow_dispatch`) run scans the **full history** with gitleaks and initially reported 10 findings — all synthetic (automation workflow keys such as `wf04_appointment_reminder`, a documented placeholder and two test-only values). They are allowlisted by exact match in `.gitleaks.toml`.

## Defects found by tests and fixed
1. Bookings/events written in a user's RLS context failed: staff cannot insert `outbox_events`/`jobs` → introduced `asSystem()` scoped elevation inside the same transaction.
2. `outbox_events.correlation_id` received explicit NULL instead of its default.
3. False-booking-claim guard matched "pricing is confirmed" and "nothing has been booked".
4. Arabic greeting not detected (`\b` with Arabic script); Arabic service matching failed (localized names) → match by slug.
5. Unknown treatment price questions received a generic price list → now "cannot verify" unless the question is generic.
6. Server components threw on unauthenticated access while the layout redirected → `requirePage()` redirect guard.
7. Local signup could not be completed (no way to read verification email) → development mailbox (`/dev/mailbox`, development mode only).
8. Retention policies were not enforced → daily `retention_purge` job.
9. (Round 2, axe) Status badges failed WCAG contrast (2.9–4.4:1) → dedicated `*-strong` text tokens (≥4.9:1); muted text on muted backgrounds 4.34:1 → 5.83:1.
10. (Round 2, axe) Focusable chart SVGs inside `aria-hidden` wrappers; `aria-label`s on the bell/account/wordmark that didn't contain the visible text.
11. (Round 2, overflow probe) Grid items expanded past the viewport on phones; `sr-only` table header cells escaped their scroll container and widened the page.
13. (PR #1 review, Codex P2) Making the visual chart `inert` (to satisfy axe `aria-hidden-focus`) also blocked pointer events, so hover/touch tooltips stopped working → removed `inert`; focus stays out via Recharts `accessibilityLayer={false}`. Regression tests failed before the fix (6/6 hover/touch) and pass after.
14. (PR #1 review, Codex P2) The Arabic notifications menu replaced the body with the original title, hiding details such as metrics and retry guidance → heading, title and body are all shown; regression test added.
12. (Round 2, CSP test) The test for blocked inline scripts first used DevTools injection, which `'strict-dynamic'` trusts — replaced with a realistic parser-inserted injection.

## Limitations of the test evidence
- Mock AI evals verify safety plumbing, tools and invariants — **not** live-model quality. Run `EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes EVAL_MAX_USD=0.50 pnpm test:evals` with a key to evaluate a real model (costs money; capped).
- The Supabase Auth Admin API was exercised only through a stub GoTrue server; Supabase Auth sign-in/sign-up/recovery flows, a real Supabase project, Vercel and a hosted n8n were not exercised. The hosted migration path was rehearsed against a local database with the real Supabase CLI.
- External providers (Meta, OpenAI, email, Google, social, external CRM, Supabase Auth) were never called.
- Performance/Core Web Vitals were not measured with field data; no load testing was performed.
