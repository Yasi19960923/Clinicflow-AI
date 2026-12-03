# Final engineering audit — updated 2026-12-03 (v0.4.0, cloud readiness)

Independent-style review of the repository at the end of this development session. Passing tests do **not** prove the software is secure.

## Verified checks (actual commands, actual results — 2026-12-03)
| Command | Result |
|---|---|
| `pnpm lint` | pass (0 problems) |
| `pnpm typecheck` | pass |
| `pnpm test` | 150/150 passed (11 files, incl. hosted-DB guards, identity selection, spend caps, n8n schedules) |
| `pnpm test:db` | 3/3 SQL files passed |
| `pnpm test:integration` | 25/25 passed (6 files, incl. stub GoTrue Admin API and the deployment-wide spend cap) |
| `pnpm db:reset && pnpm test:evals` | 63/63 passed (mock provider) |
| `pnpm build` | pass |
| `pnpm test:smoke` (local production build, `SMOKE_DEMO=1`) | 12/12 passed |
| `pnpm db:rehearse:hosted` | 9/9 migrations via Supabase CLI 3.2.0; SQL policy tests 4/4 on the pushed schema |
| `pnpm test:e2e` | 72/72 passed (desktop + mobile, EN + AR, axe, CSP, chart hover/touch/focus, Arabic notifications) |
| `pnpm audit --prod` | no known vulnerabilities |
| `gitleaks detect` (full history) | no leaks with `.gitleaks.toml` (exact-match allowlist of synthetic values) |
| n8n validator / WF01 | 12/12 valid; WF01 8/8 end-to-end checks in a local n8n 2.49.9 with a per-run demo credential |
| GitHub Actions | `main` @ f630445 ✅ 3/3 jobs; dev branch @ 2362f92 ✅ 3/3 jobs; latest run: see the pull request |

## Audit by area
| Area | Assessment |
|---|---|
| Architecture | Modular monolith with clear `features/*` boundaries; business logic out of route files; provider interfaces with mocks. |
| Database integrity | Composite tenant FKs, exclusion constraint, CHECK constraints, unique dedup keys, append-only audit; forward-only migrations; generated types. |
| Tenant isolation / authorization | RLS on every table (tested), server-side permissions, org from validated membership. `withService` usage reviewed: limited to webhooks, workers, demo provisioning, auth bootstrap, widget — each scoped by a verified org. |
| Authentication | Revocable server sessions, bcrypt, single-use hashed tokens, rate limits, no enumeration. On hosted Supabase the app never writes the `auth` schema: users are created/deleted through the Supabase Auth Admin API only (stub-tested), and the built-in password provider is disabled. Supabase Auth flows (callback, recovery, session refresh) are implemented but not live-tested. |
| Webhook security | Raw-body HMAC with timing-safe compare; replay window for internal APIs; dedup; monotonic statuses. |
| AI safety | Deterministic pre-classification, fixed safe replies, scoped tools, server-held confirmations, false-claim guard, budgets; 63 evals. Live model unevaluated. |
| Privacy | Synthetic-only defaults, consent history, export/erasure, retention enforcement (DB only), no compliance claims. |
| Reliability | Outbox + leased job queue, backoff with jitter, dead-letter, manual retry, idempotent handlers. |
| Error handling | Sanitized error envelope with correlation IDs; error/loading/empty states in UI. |
| Deployment safety | Local DB tooling refuses hosted Supabase; hosted migrations only via the pinned Supabase CLI wrapper (dry run by default, explicit host confirmation); non-destructive smoke suite; TLS default for remote DBs; rollback runbook. Nothing deployed. |
| Dependencies | Exact pins + lockfile; audit clean; CI action SHAs verified against upstream tags and upgraded to Node 24 releases. |
| UI / mobile / accessibility | axe-core WCAG 2.1 A/AA scan of 22 routes in EN and AR (and dark mode, manually): 0 serious/critical violations after fixing contrast, chart focus and accessible-name issues. Automated scanning is not a full manual WCAG audit (screen-reader and keyboard walkthroughs not performed). |
| Localization | Complete EN/AR UI: all dashboard pages, forms, statuses/enums, toasts, API errors, notifications, landing and privacy page; RTL verified on desktop and mobile by E2E. Data (names, service names, seeded message bodies, staff-entered notes) is shown as stored. `/dev/mailbox` (development only) and the fictional clinic website copy stay English. |
| Performance | Server rendering, pagination/limits, indexes for main queries; no profiling or Web Vitals measurement performed. |
| CI/CD | Lint, typecheck, unit, SQL, integration, evals, build, E2E, audit, gitleaks; least-privilege permissions; SHA-pinned actions. **Executed on GitHub-hosted runners and green** on `main` and the dev branch. |
| Documentation | README, architecture, database, API + OpenAPI, integrations, threat model, privacy, production readiness, deployment, demo, testing, portfolio docs. |

## Defects fixed in this session
See `docs/testing.md` § "Defects found by tests and fixed" (8 items, including two found by integration tests in the booking/outbox path and the incomplete local signup journey).

## Resolved in round 2
- Dashboard Arabic translation (was: page bodies English) · nonce-based CSP (was: `'unsafe-inline'` scripts) · WF01 executed end to end (was: import only) · CI action SHAs verified (was: unverified) · CI executed on GitHub (was: never run) · accessibility scan + fixes · mobile overflow fixes.

## Remaining defects / gaps (known)
1. Inbox/notifications use polling, not Supabase Realtime.
2. `style-src` still allows `'unsafe-inline'` (inline style attributes from Radix/Recharts/sonner); scripts are nonce-only.
3. Google Calendar OAuth connect flow not implemented; HubSpot/Zoho not implemented.
4. n8n verified as a local process only; the Docker Compose stack was not run (no Docker daemon) and no hosted n8n was used.
5. Supabase hosted deployment, Supabase Auth flows and Realtime not exercised (Admin API path stub-tested; hosted migrations rehearsed locally with the Supabase CLI).
6. Rate limiting is DB-backed (adequate for demo scale only).
7. Vercel cron on the Hobby plan runs at most daily; the scheduler needs n8n (or a paid plan) for sub-daily reminders.
8. No manual screen-reader/keyboard audit; no performance/field Web Vitals measurement.

## Untested integrations
WhatsApp Cloud API (live), OpenAI Responses API and embeddings, Resend email, Google Calendar, Instagram/Facebook messaging, external REST CRM, Supabase Auth.

## Required external credentials
`OPENAI_API_KEY`; `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` (+ Meta approvals and templates); `EMAIL_API_KEY`/`EMAIL_FROM_ADDRESS`; `SOCIAL_APP_ID`/`SOCIAL_APP_SECRET` (+ Meta permissions); Google OAuth client; Supabase project keys; production secrets (`APP_SESSION_SECRET`, `CRON_SECRET`, `INTERNAL_API_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `N8N_ENCRYPTION_KEY`).

## Deployment blockers
No hosting accounts were used; deployment is documented only (`docs/deployment.md`). Real-patient use is blocked by regulatory/privacy assessment requirements.

## Regulatory limitations
No DHA/DoH/MOHAP/HIPAA/GDPR/UAE PDPL compliance is claimed; Federal Law No. 2 of 2019 data-localization and transfer requirements must be assessed for hosting, backups, logs and AI processing.

## Recommended next steps
1. ✅ v0.4.0 merged to `main` (`499a3ad`, 2026-12-03; post-merge CI green).
2. Deploy the v0.5.0 preview (Supabase Free + Vercel Hobby, synthetic data, mock AI) following `docs/hosted-preview-v0.5.0.md`; run `pnpm test:smoke` against it. Decide the live model before adding an OpenAI key (`gpt-5-mini` shuts down on 2026-12-11).
3. Wire Supabase Realtime; run a hosted n8n against the preview with WF01–WF12.
4. Live-test OpenAI with a budgeted key (`OPENAI_DAILY_SPEND_CAP_USD`, OpenAI project budget) and run capped live evals.
5. WhatsApp sandbox/test number with approved templates in a non-patient setting.
