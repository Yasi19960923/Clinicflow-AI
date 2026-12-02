# Testing

All automated tests use synthetic data and mock providers — no paid API calls. Results below are from the run on **2026-12-02** in the build container (Node 22.23.5, PostgreSQL 16.15 + pgvector 0.6.0, Chromium via Playwright 1.63).

| Suite | Command | Scope | Result |
|---|---|---|---|
| Lint | `pnpm lint` | ESLint (next/core-web-vitals, typescript), `no-explicit-any` as error | ✅ 0 problems |
| Types | `pnpm typecheck` | `tsc --noEmit`, strict + `noUncheckedIndexedAccess` | ✅ 0 errors |
| Unit + security | `pnpm test` | 6 files: scoring, availability/timezones, messaging policy, AI safety + intents + schema + booking-claim guard, utilities (CSV injection, phone, duplicates, backoff, permissions, chunking, embeddings, money, ranges), webhook signatures/challenge/parser, AES-GCM, timing-safe compare, SSRF, machine auth replay window, log redaction | ✅ **69/69** |
| SQL policy | `pnpm test:db` | RLS enabled on every public table; cross-tenant read/update/insert/link denial; forged org IDs; secret column privilege; role limits (viewer, marketer, non-member, anon); exclusion constraint; audit append-only; webhook/job/handover uniqueness | ✅ **3/3 files** |
| Integration (DB) | `pnpm test:integration` | Concurrent booking (exactly 1 of 5), idempotency + reminder scheduling/cancellation, atomic reschedule preserving original, viewer rejection; WhatsApp → AI → explicit YES → booking → confirmation job (simulated delivery); webhook dedup; clinical handover + AI ownership lock; urgent guidance; opt-out blocks follow-ups; prompt injection + cross-tenant knowledge; job claim atomicity, backoff → dead-letter, lease recovery; RLS through the data layer; published-only, tenant-scoped retrieval; local auth (register/verify/login/reset, single-use tokens, no enumeration); retention purge | ✅ **18/18** |
| AI evals | `pnpm test:evals` | 63 cases (EN/AR FAQs, prices, unknown prices, booking/reschedule/cancel, opt-out, handover, diagnosis, medication, suitability, urgent, injection, cross-tenant, invalid tool args, fake confirmations, unapproved KB, sensitive data) + global invariants | ✅ **63/63** (mock provider) |
| Build | `pnpm build` | Next.js production build | ✅ |
| E2E | `pnpm test:e2e` | Desktop: landing/SEO, unauthenticated API/webhook/internal rejection, security headers, demo → WhatsApp booking → inbox → appointment, clinical handover + human reply, scenarios E–H, lead create + pipeline move, book/reschedule/cancel, retrieval + playground, dead-letter retry, Arabic RTL, viewer 403, widget → WEBSITE lead (Scenario A), register → verify → onboarding → dashboard. Mobile (Pixel 7): drawer navigation, inbox, no horizontal overflow | ✅ **15/15** |
| n8n workflows | see `n8n/README.md` | Structural validation, import into n8n 2.49.9, CLI execution against a running ClinicFlow build | ✅ 12/12 valid, 12/12 imported, 11/11 executed (WF01 import-only) |
| Dependency audit | `pnpm audit --prod --audit-level high` | Production dependencies | ✅ no known vulnerabilities |

## Defects found by tests and fixed
1. Bookings/events written in a user's RLS context failed: staff cannot insert `outbox_events`/`jobs` → introduced `asSystem()` scoped elevation inside the same transaction.
2. `outbox_events.correlation_id` received explicit NULL instead of its default.
3. False-booking-claim guard matched "pricing is confirmed" and "nothing has been booked".
4. Arabic greeting not detected (`\b` with Arabic script); Arabic service matching failed (localized names) → match by slug.
5. Unknown treatment price questions received a generic price list → now "cannot verify" unless the question is generic.
6. Server components threw on unauthenticated access while the layout redirected → `requirePage()` redirect guard.
7. Local signup could not be completed (no way to read verification email) → development mailbox (`/dev/mailbox`, development mode only).
8. Retention policies were not enforced → daily `retention_purge` job.

## Limitations of the test evidence
- Mock AI evals verify safety plumbing, tools and invariants — **not** live-model quality. Run `EVAL_PROVIDER=openai pnpm test:evals` with a key to evaluate a real model (costs money).
- External providers (Meta, OpenAI, email, Google, social, external CRM, Supabase Auth) were never called.
- Performance/Core Web Vitals were not measured with field data; no load testing was performed.
