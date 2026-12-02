# Final engineering audit — 2026-12-02

Independent-style review of the repository at the end of this development session. Passing tests do **not** prove the software is secure.

## Verified checks (actual commands, actual results)
| Command | Result |
|---|---|
| `pnpm lint` | pass (0 problems) |
| `pnpm typecheck` | pass |
| `pnpm test` | 69/69 passed (6 files) |
| `pnpm test:db` | 3/3 SQL files passed |
| `pnpm test:integration` | 18/18 passed (4 files) |
| `pnpm db:reset && pnpm test:evals` | 63/63 passed (mock provider) |
| `pnpm build` | pass |
| `pnpm test:e2e` | 15/15 passed (desktop + mobile) |
| `pnpm audit --prod --audit-level high` | no known vulnerabilities |
| n8n 2.49.9 import / execution | 12/12 imported; 11/11 executed successfully against ClinicFlow; one real N8N-executor job claimed, executed and completed |

## Audit by area
| Area | Assessment |
|---|---|
| Architecture | Modular monolith with clear `features/*` boundaries; business logic out of route files; provider interfaces with mocks. |
| Database integrity | Composite tenant FKs, exclusion constraint, CHECK constraints, unique dedup keys, append-only audit; forward-only migrations; generated types. |
| Tenant isolation / authorization | RLS on every table (tested), server-side permissions, org from validated membership. `withService` usage reviewed: limited to webhooks, workers, demo provisioning, auth bootstrap, widget — each scoped by a verified org. |
| Authentication | Revocable server sessions, bcrypt, single-use hashed tokens, rate limits, no enumeration. Supabase Auth path not live-tested. |
| Webhook security | Raw-body HMAC with timing-safe compare; replay window for internal APIs; dedup; monotonic statuses. |
| AI safety | Deterministic pre-classification, fixed safe replies, scoped tools, server-held confirmations, false-claim guard, budgets; 63 evals. Live model unevaluated. |
| Privacy | Synthetic-only defaults, consent history, export/erasure, retention enforcement (DB only), no compliance claims. |
| Reliability | Outbox + leased job queue, backoff with jitter, dead-letter, manual retry, idempotent handlers. |
| Error handling | Sanitized error envelope with correlation IDs; error/loading/empty states in UI. |
| Dependencies | Exact pins + lockfile; audit clean; CI action SHAs need confirmation. |
| UI / mobile / accessibility | Consistent design tokens, dark mode, skip link, labelled controls, focus styles, reduced motion, chart table views; mobile layout E2E-tested. No formal WCAG audit performed. |
| Localization | Navigation, auth, widget, landing hero, AI replies, templates and knowledge in EN/AR with RTL. **Most dashboard page body strings remain English.** |
| Performance | Server rendering, pagination/limits, indexes for main queries; no profiling or Web Vitals measurement performed. |
| CI/CD | Lint, typecheck, unit, SQL, integration, evals, build, E2E, audit, gitleaks with least-privilege permissions — **not yet executed on GitHub** at time of writing. |
| Documentation | README, architecture, database, API + OpenAPI, integrations, threat model, privacy, production readiness, deployment, demo, testing, portfolio docs. |

## Defects fixed in this session
See `docs/testing.md` § "Defects found by tests and fixed" (8 items, including two found by integration tests in the booking/outbox path and the incomplete local signup journey).

## Remaining defects / gaps (known)
1. Dashboard page body text not translated to Arabic (layout is RTL-correct).
2. Inbox/notifications use polling, not Supabase Realtime.
3. CSP allows `'unsafe-inline'` scripts.
4. Google Calendar OAuth connect flow not implemented; HubSpot/Zoho not implemented.
5. WF01 n8n workflow import-verified only; Docker Compose stack not run (no Docker daemon).
6. Supabase hosted deployment, Supabase Auth and Realtime not exercised.
7. Rate limiting is DB-backed (adequate for demo scale only).
8. CI workflow action SHAs were pinned without online verification.

## Untested integrations
WhatsApp Cloud API (live), OpenAI Responses API and embeddings, Resend email, Google Calendar, Instagram/Facebook messaging, external REST CRM, Supabase Auth.

## Required external credentials
`OPENAI_API_KEY`; `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` (+ Meta approvals and templates); `EMAIL_API_KEY`/`EMAIL_FROM_ADDRESS`; `SOCIAL_APP_ID`/`SOCIAL_APP_SECRET` (+ Meta permissions); Google OAuth client; Supabase project keys; production secrets (`APP_SESSION_SECRET`, `CRON_SECRET`, `INTERNAL_API_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `N8N_ENCRYPTION_KEY`).

## Deployment blockers
No hosting accounts were used; deployment is documented only (`docs/deployment.md`). Real-patient use is blocked by regulatory/privacy assessment requirements.

## Regulatory limitations
No DHA/DoH/MOHAP/HIPAA/GDPR/UAE PDPL compliance is claimed; Federal Law No. 2 of 2019 data-localization and transfer requirements must be assessed for hosting, backups, logs and AI processing.

## Recommended next steps
1. Push and let GitHub Actions run; fix any CI-environment differences.
2. Deploy a preview (Vercel + Supabase) with synthetic data; run E2E against it.
3. Wire Supabase Realtime; implement nonce CSP; translate remaining dashboard strings.
4. Live-test OpenAI with a budgeted key and run evals against the real model.
5. WhatsApp sandbox/test number with approved templates in a non-patient setting.
