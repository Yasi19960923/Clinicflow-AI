# Demonstrated capabilities and evidence

This page lists what ClinicFlow AI actually demonstrates and how each item was verified. It is deliberately conservative: a capability is called **live** only if it was exercised against the hosted preview at https://clinicflow-ai-azure.vercel.app. **Simulated** means a mock that runs the real application logic but never contacts the external provider. All data is synthetic.

**Legend**
- ✅ Live: verified on the hosted preview (2026-12-03, [`hosted-preview-evidence.md`](hosted-preview-evidence.md)).
- ✅ Tested: covered by automated tests in CI ([`testing.md`](testing.md)).
- 🟡 Simulated: the mock or simulator runs the real pipeline, and no external call is made.
- ⚪ Implemented, not live-tested: the code exists and is unit- or integration-tested against fakes, but has never talked to the real provider.
- ⬜ Not implemented.

## Platform and tenancy
| Capability | Status | Evidence |
|---|---|---|
| Per-visitor sandbox tenant (owner role, 4 h TTL, AI quota) | ✅ Live · ✅ Tested | Live QA #3 (ready in 3.2 s). `features/demo/session.ts`. `tests/integration/demo-isolation.test.ts` |
| Sandbox expiry and cleanup (org, data and auth users deleted) | ✅ Live · ✅ Tested | Evidence §6: forced expiry gives 403, then cleanup, then 401, with 0 orphaned users |
| Tenant isolation by RLS on 55/55 tables, composite tenant FKs | ✅ Live · ✅ Tested | Live QA #15 and #15.5. `supabase/tests/01_tenant_isolation.sql`. `tests/integration/queue-and-tenancy.test.ts` |
| Server-side permissions for 8 roles | ✅ Tested | `lib/permissions`. E2E `core.spec.ts` |
| Authentication: signed session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`) | ✅ Live · ✅ Tested | Live QA #17. Smoke "demo sandbox" |
| Supabase Auth Admin API (create and delete sandbox users) | ✅ Live · ✅ Tested (stub GoTrue) | Evidence §6. `tests/integration/supabase-identity.test.ts` |
| Supabase Auth email sign-up and password recovery | ⚪ | Requires a team mailbox; see [`hosted-preview-v0.5.0.md`](hosted-preview-v0.5.0.md) §7.2 step 6 |
| Local auth (bcrypt, verification, reset, revocable sessions) | ✅ Tested | `tests/integration/auth-and-privacy.test.ts` (local or CI only; disabled on a hosted database) |

## CRM, inbox and booking
| Capability | Status | Evidence |
|---|---|---|
| Leads, Kanban pipeline, stage history, notes, tags | ✅ Live · ✅ Tested | Live QA #5, screenshots `05-*`. E2E `journeys.spec.ts` |
| Explainable lead scoring with audited overrides | ✅ Tested | `tests/unit/scoring.test.ts` |
| CSV import with preview, formula-safe export | ✅ Tested | `tests/unit/utils.test.ts`, E2E |
| Omnichannel inbox, AI/human ownership lock, notes, templates | ✅ Live · ✅ Tested | Live QA #7 and #10, screenshot `07-inbox-conversation.png` |
| Availability engine (hours, breaks, holidays, buffers, notice, horizon) | ✅ Tested | `tests/unit/availability.test.ts` |
| Staff booking and rescheduling | ✅ Live · ✅ Tested | Live QA #8 and #9. `tests/integration/booking.test.ts` |
| Double-booking prevention (GiST exclusion constraint) | ✅ Live · ✅ Tested | Live QA #11: 5 concurrent requests, exactly 1 booked. `supabase/tests/02_booking_and_integrity.sql` |

## AI assistant
| Capability | Status | Evidence |
|---|---|---|
| Deterministic safety policy before any model call (EN and AR: urgent, clinical, injection, sensitive IDs, opt-out) | ✅ Live (mock) · ✅ Tested | Live QA #10. `tests/unit/ai-safety.test.ts`. 63/63 evals |
| Booking only after an explicit "YES" to a server-held pending action; no booking claim without backend success | ✅ Live (mock) · ✅ Tested | Live QA #7 (reference `A-000121`). `tests/integration/journey.test.ts` |
| Answers from approved knowledge (RAG, tenant-scoped, published-only) | ✅ Live (mock embeddings) · ✅ Tested | Live QA #6 and #19.5. `tests/integration/knowledge-embedding-space.test.ts` |
| Mock provider for every public visitor | ✅ Live | Live QA #19: `aiProvider=mock`, provider badge on the AI agent page |
| OpenAI Responses API provider and embeddings (`gpt-5.4-mini`, `text-embedding-3-small`) | ⚪ | `features/ai-agent/providers/openai.ts`. No API key configured; never run against OpenAI |
| Spend control: atomic worst-case reservation against a daily cap; unpriced or deprecated models refused | ✅ Tested (fake provider) · ⚪ live | `tests/integration/ai-spend-*.test.ts`, `tests/unit/ai-budget.test.ts` |
| Live-AI allowlist gate (never for demo sandboxes; anonymous website widget refused for live organizations) | ✅ Tested | `tests/unit/live-access.test.ts`, `tests/integration/live-ai-access.test.ts` |

## Automation
| Capability | Status | Evidence |
|---|---|---|
| Transactional outbox and durable job queue (SKIP LOCKED, leases, backoff with jitter, dead-letter, manual retry) | ✅ Live · ✅ Tested | Live QA #11: reminder SUCCEEDED; injected failure retried to SUCCEEDED |
| 12 workflows (confirmation, reminders, follow-ups, no-show, failure recovery, daily summary…) on the built-in executor | ✅ Live (on demand) · ✅ Tested | Automations page, screenshot `11-automations.png` |
| Scheduled daily scheduler tick (Vercel Cron, `CRON_SECRET`) | Strong indirect evidence of the first run: expired sandboxes were cleaned at 03:41 UTC on 2026-12-04 without a sandbox launch. The cron request log was not retained. | [`hosted-preview-evidence.md`](hosted-preview-evidence.md) §6. Expired sandboxes are also cleaned on every new sandbox (verified) |
| 12 importable n8n workflows calling signed internal APIs | ✅ All 12 executed by a local n8n 2.49.9 against a local ClinicFlow (2026-12-04) · not hosted | [`live-ai-and-n8n-verification.md`](live-ai-and-n8n-verification.md) §4, [`n8n/README.md`](../n8n/README.md) |

## Channels and integrations
| Integration | Status on the preview | Notes |
|---|---|---|
| WhatsApp simulator (Meta-shaped payloads through the real parser and pipeline) | 🟡 Simulated, ✅ live | Live QA #7 |
| WhatsApp Cloud API (signed webhook, sending, templates, 24 h window) | ⚪ | Signature, challenge and parser tests. Needs Meta approval and templates |
| Website chat widget | ✅ Live | Live QA #6, screenshot `06-website-chatbot.png` |
| Email | 🟡 Mock outbox · ⚪ Resend adapter | `EMAIL_PROVIDER=mock` |
| Instagram / Facebook | 🟡 Simulated inbound · ⚪ webhook handler | Needs approved Meta app permissions |
| Google Calendar | 🟡 Mock sync · ⚪ adapter · ⬜ OAuth connect flow | Simulated syncs are labelled `SIMULATED` |
| External CRM | 🟡 Mock · ⚪ signed REST connector · ⬜ HubSpot/Zoho | |
| Supabase Realtime | ⬜ in the UI (publication prepared; UI polls) | |

## Experience, security and operations
| Capability | Status | Evidence |
|---|---|---|
| English and Arabic with full RTL | ✅ Live · ✅ Tested | Live QA #13, screenshots `13-*`. `tests/unit/i18n.test.ts`. E2E `i18n-a11y.spec.ts` |
| Responsive mobile layout | ✅ Live · ✅ Tested | Live QA #14 (Pixel 7, no horizontal overflow), screenshots `14-*` |
| Accessibility: axe-core WCAG 2.1 A/AA scan of 22 routes in EN and AR | ✅ Tested | E2E `i18n-a11y.spec.ts` (0 serious or critical) |
| Per-request nonce CSP, HSTS preload, `nosniff`, `X-Frame-Options: DENY`, referrer policy | ✅ Live · ✅ Tested | Live QA #18. `tests/unit/csp.test.ts` |
| Machine endpoints and `/dev/*` closed to the public | ✅ Live | Smoke suite |
| Health endpoint that discloses no diagnostics anonymously | ✅ Live | Live QA #2 |
| Analytics with documented metric definitions and CSV export | ✅ Live | Live QA #12 |
| Guarded hosted migrations (dry run by default, explicit confirmation, local DB tooling refuses hosted URLs) | ✅ Used for the preview · ✅ Tested | Evidence §3. `tests/unit/db-target.test.ts`, `tests/integration/hosted-alias-guard.test.ts` |
| Webhook HMAC verification, replay window, AES-GCM secrets, SSRF guard, log redaction | ✅ Tested | `tests/security/webhook-and-crypto.test.ts` |

## Not claimed
- No live message has been sent to WhatsApp, email or social networks.
- No OpenAI request has been made.
- No real patient data has been processed.
- No business results have been measured.
- No regulatory compliance (DHA/DoH/MOHAP/HIPAA/GDPR) is claimed.
