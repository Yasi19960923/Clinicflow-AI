# Integrations

Every integration sits behind an interface with a mock that executes the **same application services** as the live adapter. Live sending is disabled unless `LIVE_MESSAGING_ENABLED=true` **and** `APP_MODE` is not `demo`. Integration states shown in Settings: `NOT_CONFIGURED`, `DEMO_MODE`, `CONNECTED`, `DEGRADED`, `ERROR` — and "saved" is shown separately from "verified".

## Status classification
| Integration | Status | Evidence / notes |
|---|---|---|
| WhatsApp Cloud API — webhook verify (GET), signed notifications (POST), parsing, dedup, status callbacks | **Implemented, not live-tested** · simulated path **verified** | `integrations/whatsapp/webhook.ts`; signature/challenge/parser unit tests; simulator journeys in integration + E2E tests. No Meta app, number or approved templates. |
| WhatsApp Cloud API — sending (text + template) | **Implemented, not live-tested** | `CloudApiWhatsAppProvider` against Graph API `/{phone-number-id}/messages`. Requires credentials, approved templates and live mode. |
| WhatsApp simulator | **Simulated and verified** | `/demo`, `/api/demo/simulate-message` (Meta-shaped payloads through the real parser/pipeline). |
| OpenAI (Responses API agent + embeddings) | **Implemented, not live-tested** | `features/ai-agent/providers/openai.ts`, `features/knowledge-base/openai-embeddings.ts`; typed against openai SDK 7.68. Default models `gpt-5.4-mini` / `text-embedding-3-small` (verified pricing registry; deprecated/unpriced models refused). Live only for organizations in `LIVE_AI_ORGANIZATION_IDS`, never demo sandboxes. No API key available. |
| Mock AI provider + mock embeddings | **Simulated and verified** | 63/63 deterministic evals; integration and E2E journeys. |
| Email — mock outbox | **Simulated and verified** | Confirmations, invitations, verification/reset emails stored in `mock_email_outbox`. |
| Email — Resend adapter, inbound email webhook | **Implemented, not live-tested** | `ResendEmailProvider`; `/api/webhooks/email` (HMAC + timestamp). |
| Instagram / Facebook Messenger | **Simulated and verified** (inbound simulation, replies) · live **blocked by external requirements** | Requires approved Meta app permissions and page/IG webhook subscriptions. Webhook handler implemented (signature check), not live-tested. |
| Google Calendar | **Mock verified**; Google adapter **implemented, not live-tested**; OAuth connect flow **not implemented** | Calendar sync jobs, failure/retry (Scenario F). |
| External CRM | Mock **verified**; signed REST connector **implemented, not live-tested** | Field mapping helper, SSRF-guarded URL, loop-prevention field. HubSpot/Zoho **not implemented** (integrate via n8n or their APIs). |
| n8n | **Imported and executed against ClinicFlow (verified locally)**: workflows 02–12 via CLI, WF01 end to end through its header-auth webhook with a per-run demo credential | See `n8n/README.md` verification table. Local n8n process only; Docker stack and hosted n8n not run. |
| Supabase Auth | **Implemented, not live-tested** | `@supabase/ssr` login/register/reset paths; local auth provider used and verified instead. |
| Supabase Realtime | **Not implemented** (publication prepared; UI polls) | |

## WhatsApp details
- **Webhook security:** `GET /api/webhooks/whatsapp` checks `hub.mode=subscribe` and the verify token (timing-safe). `POST` verifies `X-Hub-Signature-256` = `sha256=HMAC_SHA256(app secret, raw body)` before parsing; invalid → 401. Payloads are schema-validated (Zod), the provider account (`phone_number_id`) is mapped to an organization through `integration_connections.external_account_id` (never from payload data), the event is persisted with a dedup key **before** processing, and duplicates are acknowledged without reprocessing.
- **Status callbacks** are idempotent (`message_delivery_events` dedup) and monotonic (sent → delivered → read; out-of-order events never move a status backwards).
- **Messaging rules:** `features/conversations/policy.ts` — 24-hour customer service window from the latest inbound message; outside it, only templates; in live mode only templates explicitly mapped to an approved Meta template name; proactive messages require consent; opt-outs (STOP / إلغاء الاشتراك) block follow-ups and service notifications; website/social proactive messages are blocked.
- **Templates:** seeded templates are examples with `provider_approved = false`. Mapping to a Meta-approved template name is an explicit, audited staff action in Settings → Message templates. Purposes: appointment confirmation, reminder, rescheduled, cancelled, consultation follow-up, no-show recovery, opt-out confirmation.
- **Going live checklist:** Meta Business verification → WhatsApp Business Account + phone number → approved templates → app secret, verify token, access token in env → subscribe webhook to `https://<app>/api/webhooks/whatsapp` → save phone number ID in Settings (mode LIVE) → `APP_MODE=production`, `LIVE_MESSAGING_ENABLED=true` → test with a staff-owned number.

## Email
Provider-independent `EmailProvider` interface (`integrations/email/provider.ts`). Inbound/bounce/unsubscribe events arrive as normalized JSON at `/api/webhooks/email` signed with `EMAIL_WEBHOOK_SECRET`; the tenant is resolved from the configured inbound address. Unsubscribe records a consent event and opts the contact out of email.

## Calendar
ClinicFlow is the scheduling source of truth. Confirmed/rescheduled/cancelled appointments enqueue `calendar_sync` jobs; event content is minimal (service + reference + branch). Failures keep the internal appointment, set `calendar_sync_status = FAILED`, and retry with backoff. Simulated syncs are labeled `SIMULATED`, never "synced". Least-privilege scope for a future OAuth flow: `https://www.googleapis.com/auth/calendar.events`.

## CRM
`CrmProvider` with `createContact/updateContact/createLead/updateLead/updateLeadStage/retrieveExternalRecord/getIntegrationHealth`. `external_record_mappings` stores external IDs, sync status and `last_sync_origin` to avoid infinite bidirectional loops. A clinic using HubSpot or Zoho would connect via their official APIs (OAuth) or an n8n workflow; neither is implemented here.
