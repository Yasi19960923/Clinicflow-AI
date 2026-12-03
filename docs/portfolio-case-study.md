# Case study: ClinicFlow AI

*This is an independent portfolio project, and all data is synthetic. No business results are claimed; any impact described below is projected, not measured.*

**Live demo:** https://clinicflow-ai-azure.vercel.app (v0.5.0, deployed 2026-12-03, mock AI, simulated channels).

**Repository:** https://github.com/Yasi19960923/Clinicflow-AI

## 1. Context and problem
Aesthetic, dermatology and dental clinics in the UAE receive inquiries at all hours on WhatsApp, their website, Instagram and email.
- Reception staff answer the same administrative questions all day: prices, hours, branches and availability.
- Follow-ups and reminders depend on someone remembering them.
- Conversations are scattered across apps.

Two constraints make this harder than a generic chatbot:
1. **Clinical safety.** An assistant must never give medical advice or decide whether a treatment is suitable. Clinical and urgent messages have to reach a human quickly.
2. **Sensitive data and strict channels.** Health information is sensitive, and WhatsApp enforces a 24-hour service window, approved templates and opt-outs.

## 2. What was built
ClinicFlow AI is a multi-tenant SaaS-style workspace that combines:
- a CRM with an explainable lead score;
- an omnichannel inbox with human takeover;
- an AI assistant (*Flow Assistant*) grounded in approved clinic knowledge;
- an appointment engine with database-enforced double-booking protection;
- a workflow-automation layer for confirmations, reminders, follow-ups, no-show recovery and failure recovery;
- analytics with documented metric definitions.

The interface is fully bilingual in English and Arabic, with right-to-left layout.

Visitors to the public demo each get an **isolated sandbox tenant**. It is created on demand from synthetic seed data and deleted, together with its login accounts, 4 hours later.

## 3. Architecture
The system is a **modular monolith**: one Next.js 16 app with domain modules in `features/*` and a single PostgreSQL database (Supabase-compatible, with pgvector). Provider adapters sit behind interfaces, and each has a mock. Diagrams and ADRs are in [`architecture.md`](architecture.md).

| Decision | Why |
|---|---|
| Modular monolith over microservices | One team and one deployable. Domain boundaries are kept in code and could be extracted later. |
| Data access with the `postgres` driver and `SET LOCAL ROLE authenticated` plus JWT claims, not supabase-js | The same RLS semantics as Supabase's PostgREST, plus multi-table transactions (booking and outbox together). It runs unchanged on plain PostgreSQL in CI. |
| RLS on every table, with composite `(organization_id, id)` foreign keys | Tenant isolation does not depend on application code being perfect; a cross-tenant link cannot even be written. |
| GiST exclusion constraint on `(provider, time range + buffer)` | Double booking is impossible even under concurrent requests. |
| Transactional outbox and a DB job queue (SKIP LOCKED, leases, backoff, dead-letter) | Side effects are atomic with the business write and retried safely, with no external broker. n8n can act as an alternative executor through signed APIs. |
| Deterministic safety policy before any model call | Urgent, clinical, prompt-injection and sensitive-ID handling is fixed code in English and Arabic, not a model judgment. |
| Server-held pending actions and an explicit "YES" | The model can only *propose* a booking; the server executes it, and only a backend success produces a "confirmed" message. |
| Mocks that run the real business logic, labelled "simulated" | The whole product can be demonstrated, tested in CI and hosted for free, without paid APIs or live messaging. |

## 4. Key flows
1. **Inquiry to booking.**
   - The customer's message arrives through a verified, de-duplicated webhook or the simulator.
   - The pipeline upserts the contact, creates and scores the lead, then runs the safety check.
   - The assistant answers from approved knowledge, or offers numbered slots.
   - The customer chooses a slot and replies "YES", and the booking is made in a transaction.
   - The outbox then queues the confirmation, reminders 24 h and 2 h before, and the calendar sync, and the lead moves to `BOOKED`.
2. **Clinical question.** The assistant sends a fixed safe reply and opens a clinician handover. The conversation's owner becomes `HUMAN`, the AI stays silent, and staff reply from the inbox.
3. **Failure recovery.** A failing job is retried with exponential backoff and jitter. After the maximum attempts it is dead-lettered and staff are notified; an authorized user can retry it manually.

## 5. Delivery and deployment
The work was delivered in pull-request-sized releases (v0.1–v0.5) with CI on every push. CI runs lint, typecheck, unit, SQL policy, integration, AI eval, build, E2E and smoke suites, plus a dependency audit and a secret scan.

v0.5.0 was deployed as a **free hosted preview** (Vercel Hobby in Frankfurt, Supabase Free):
- **Migrations:** 10 forward-only migrations were applied through a guarded process (dry run first, explicit confirmation). Local reset and shim tooling refuses hosted URLs by design.
- **Configuration:** demo mode, mock AI and messaging disabled, enforced by code-level switches. No OpenAI key is configured.
- **Verification on production:**
  - remote smoke suite 12/12;
  - live Playwright QA 21/21, covering CRM, AI booking, handover, automations, concurrency, tenant isolation, English/Arabic, mobile, headers and cookies;
  - sandbox expiry and cleanup forced and checked in the live database.

  Evidence and screenshots: [`hosted-preview-evidence.md`](hosted-preview-evidence.md).
- **Cost:** $0.

## 6. Engineering challenges and how they were solved
| Challenge | Resolution |
|---|---|
| RLS had to behave identically on plain PostgreSQL in CI and on Supabase | A small local-only auth shim recreates `auth.uid()` and the Supabase roles. The app switches role per transaction exactly as PostgREST does. |
| Users must not write system tables, yet events must be atomic with business writes | A scoped `asSystem()` privilege switch inside the already-authorized transaction. The issue was found by integration tests. |
| Avoiding false "booked" claims while allowing phrases like "nothing has been booked" | A precise booking-claim guard, validated by the eval suite (63 English/Arabic cases). |
| A public demo must not leak tenants or accumulate data | Per-visitor sandbox tenants with quotas and a 4 h TTL; cleanup on every new sandbox and by a daily cron; login accounts deleted through the Supabase Auth Admin API after commit. Verified on production. |
| Hosted migrations without endangering the Supabase-managed `auth` schema | The app never writes `auth.*`. Migrations are pushed with the Supabase CLI or management API, recorded under their file versions, and checked against the repository (MD5) and against a locally built schema fingerprint. |
| Deployment-time configuration faults | The first demo attempts on the preview failed because the stored Supabase secret key was invalid (`UNAUTHORIZED_INVALID_API_KEY` in the Supabase edge logs). The key was regenerated in the dashboard with no code change. Failed attempts left no rows and no accounts behind. |
| Paid-AI cost safety | Every paid request atomically reserves its worst-case cost against a deployment-wide daily cap before it is sent. Models without verified pricing fail closed. Live AI needs both a key and an allowlisted, non-demo organization. Tested with a fake provider; not yet run against OpenAI. |

## 7. Results
**Measured on the deployed preview:**
- every test suite passes in CI;
- 12/12 smoke tests and 21/21 live checks pass on production, with 0 browser console errors;
- a sandbox is ready in about 3 s;
- 5 concurrent booking attempts on one slot produce exactly 1 booking;
- other tenants' rows visible from a sandbox: 0.

**Projected, not measured:**
- faster first responses outside office hours;
- fewer repetitive reception tasks;
- fewer missed follow-ups and no-shows.

Any real impact would require a pilot with real consent, governance and measurement.

## 8. Honest limitations
- WhatsApp, email, Instagram/Facebook, Google Calendar and external CRM run as **mocks or simulators**. Their live adapters are implemented but **not live-tested**.
- The AI runs on a **deterministic mock provider**. The OpenAI integration has never been called, so the evals do not measure live-model quality.
- n8n is verified against a local instance only. The hosted preview uses the built-in executor and a daily Vercel cron.
- Supabase Auth email sign-up and password recovery are not live-tested.
- Free-tier hosting brings these limits:
  - Supabase pauses when inactive.
  - Vercel Hobby allows only non-commercial use and at most a daily cron.
  - The runtime is Node.js 26.x because of the `engines` range.
- No regulatory compliance is claimed.

Full list: [`capabilities.md`](capabilities.md), [`production-readiness.md`](production-readiness.md).

## 9. What I would do next
Run a capped live-model evaluation of `gpt-5.4-mini` against the 63-case suite, wire Supabase Realtime into the inbox, implement the Google Calendar OAuth flow, and add an observability backend (log drain, tracing, dead-letter alerts). Before any real patient data, the system would need a third-party security and privacy review.
