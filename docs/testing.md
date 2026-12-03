# Testing

All automated tests use synthetic data and mock providers — no paid API calls. Results below are from the run on **2026-12-03** (re-run after the PR #1 review fix) in the build container (Node 22.23.5, PostgreSQL 16 + pgvector, Chromium via Playwright 1.63; n8n 2.49.9 on Node 24.23.0). Raw output was kept outside the repository; the counts below are copied from it.

| Suite | Command | Scope | Result |
|---|---|---|---|
| Lint | `pnpm lint` | ESLint (next/core-web-vitals, typescript), `no-explicit-any` as error | ✅ 0 problems |
| Types | `pnpm typecheck` | `tsc --noEmit`, strict + `noUncheckedIndexedAccess` | ✅ 0 errors |
| Unit + security | `pnpm test` | 8 files: scoring, availability/timezones, messaging policy, AI safety + intents + schema + booking-claim guard, utilities, webhook signatures/challenge/parser, AES-GCM, timing-safe compare, SSRF, machine auth replay window, log redaction, **CSP builder (nonce, strict-dynamic, no unsafe-inline, nonce/origin validation)**, **i18n catalogs (identical EN/AR key sets, placeholders and rich-text tags, no untranslated Arabic values)** | ✅ **100/100** |
| SQL policy | `pnpm test:db` | RLS on every public table; cross-tenant read/update/insert/link denial; forged org IDs; secret column privilege; role limits; exclusion constraint; append-only audit; uniqueness | ✅ **3/3 files** |
| Integration (DB) | `pnpm test:integration` | Concurrent booking, idempotency, atomic reschedule, WhatsApp → AI → YES → booking journey, webhook dedup, handover lock, urgent guidance, opt-out, prompt injection, cross-tenant knowledge, queue claims/backoff/dead-letter/leases, RLS through the data layer, tenant-scoped retrieval, local auth, retention purge | ✅ **18/18** |
| AI evals | `pnpm db:reset && pnpm test:evals` | 63 cases (EN/AR) + global invariants | ✅ **63/63** (mock provider) |
| Build | `pnpm build` | Next.js production build (all pages dynamic; `proxy.ts` registered) | ✅ |
| E2E | `pnpm test:e2e` | See below | ✅ **72/72** (1.9 min) |
| n8n structure | `N8N_NODES_BASE=… node scripts/validate-n8n-workflows.mjs` | Node types/versions exist in n8n-nodes-base, connections valid | ✅ **12/12** |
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

### Continuous integration (GitHub Actions)
Workflow `.github/workflows/ci.yml` — jobs *Lint, typecheck, unit tests*; *DB policy, integration, AI evals, build, E2E*; *Dependency audit & secret scan*. Triggers: push to `main`, `claude/**`, `feat/**`; `pull_request`; `workflow_dispatch`.
- Actions are pinned by commit SHA. Every SHA was verified with `git ls-remote` against the upstream tag (the original v4-era pins all matched) and then upgraded to Node 24 releases at least two weeks old: checkout v7.0.1, setup-node v7.1.0, upload-artifact v7.0.2, pnpm/action-setup v6.1.1, gitleaks-action v3.0.0. `actionlint` 1.7.7: no issues.
- Recorded runs: `main` @ `f630445` — all 3 jobs ✅ (run 46935111525); dev branch @ `2362f92` — all 3 jobs ✅ (run 46946660645). Latest results are on the pull request.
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
- Mock AI evals verify safety plumbing, tools and invariants — **not** live-model quality. Run `EVAL_PROVIDER=openai pnpm test:evals` with a key to evaluate a real model (costs money).
- External providers (Meta, OpenAI, email, Google, social, external CRM, Supabase Auth) were never called.
- Performance/Core Web Vitals were not measured with field data; no load testing was performed.
