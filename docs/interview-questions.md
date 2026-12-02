# Likely interview questions & prepared answers

**How do you stop the AI from giving medical advice?** A deterministic classifier (EN/AR) runs before any model call and returns fixed, pre-approved replies plus a clinician handover for clinical, medication, suitability and urgent messages. The model's own safety category is also enforced afterwards. Evaluated with 13 medical/urgent cases.

**How do you prevent double booking?** A PostgreSQL exclusion constraint on provider + time range (including buffer) for active statuses, plus server-side revalidation. Five concurrent requests → exactly one succeeds (integration and E2E tested).

**What happens if the WhatsApp webhook is delivered twice or out of order?** Events are persisted with a dedup key before processing; messages have unique external IDs; delivery statuses only move forward and are recorded idempotently.

**Why a transactional outbox instead of calling n8n directly?** The event is committed atomically with the business change, so nothing is lost if n8n is down; jobs are retried with backoff and dead-lettered. Delivery is at-least-once; handlers are idempotent.

**How does tenant isolation work?** RLS on every table with membership-based policies, composite tenant FKs, org resolved server-side from validated memberships. Proven by SQL tests and an in-app cross-tenant probe.

**How would you go live with WhatsApp?** Meta business verification, WABA + number, approved templates mapped in Settings, credentials in env, webhook subscription, LIVE mode, then a staged rollout with monitoring of delivery failures and opt-outs.

**What would you change for production scale?** Supabase Realtime, Redis rate limiting, nonce CSP, OpenTelemetry, live-model evals and red-teaming, data-residency-compliant hosting and an independent compliance assessment.

**What's not real in the demo?** All data, and every external provider — they're mocks that execute the real application logic and are labeled "simulated".
