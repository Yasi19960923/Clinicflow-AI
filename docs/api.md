# API

All endpoints are Next.js route handlers under `/api`. A maintainable OpenAPI 3.1 description of the main endpoints is in [`openapi.yaml`](openapi.yaml).

## Conventions
- **Success:** `{ "data": … }` with 200/201. **Error:** `{ "error": { "code", "message", "details?", "correlationId" } }`. Every response carries `x-correlation-id`. Internal errors are sanitized (`INTERNAL_ERROR`); details are only logged (redacted).
- **Error codes → status:** `UNAUTHENTICATED` 401 · `INVALID_SIGNATURE` 401 · `FORBIDDEN`/`CSRF_REJECTED` 403 · `NOT_FOUND` 404 · `CONFLICT`/`SLOT_UNAVAILABLE`/`CONFIRMATION_REQUIRED` 409 · `PAYLOAD_TOO_LARGE` 413 · `VALIDATION_FAILED`/`POLICY_BLOCKED` 422 · `RATE_LIMITED`/`BUDGET_EXCEEDED` 429 · `UNAVAILABLE` 503.
- **Authenticated endpoints** (`authed()`): session cookie, active org resolved server-side from a validated membership (never from the request), permission check, same-origin check for mutations (CSRF), per-user DB-backed rate limit, Zod validation, 64 KB default body limit.
- **Machine endpoints:** `/api/internal/*`, `/api/webhooks/email`, `/api/webhooks/n8n` require `x-clinicflow-timestamp` + `x-clinicflow-signature: sha256=HMAC(secret, "<ts>.<raw body>")` (±5 min). `/api/internal/scheduler` uses `Authorization: Bearer <CRON_SECRET>`. Meta webhooks use `X-Hub-Signature-256`.
- **Idempotency:** `POST /api/appointments` accepts `idempotencyKey`; webhook events, messages, jobs and outbox events are de-duplicated by unique keys.
- **Pagination:** `page` + `pageSize` (leads, contacts); lists are capped server-side.

## Endpoints
| Method & path | Auth / permission | Purpose |
|---|---|---|
| GET `/api/health` | public (diagnostics for admins) | Liveness + DB check; minimal public output |
| POST `/api/auth/login` · `register` · `logout` · `forgot-password` · `reset-password` | public, rate-limited | Local auth (or Supabase Auth when configured) |
| POST `/api/onboarding` | session | Create organization with caller as OWNER |
| POST `/api/invitations/accept` | session (email must match) | Accept invitation |
| POST `/api/demo/session` · `reset` · `simulate-message` · `scenarios` | public (rate-limited) / demo owner | Isolated sandboxes, simulators, scenarios E–H |
| GET/POST `/api/leads` | leads:read / leads:write | List (filters, sort, pagination) / create (duplicate detection) |
| GET/PATCH `/api/leads/[id]` | leads:read / leads:write (+score override: managers) | Detail / stage, assignment, tags, archive, score override |
| POST `/api/leads/[id]/notes` | leads:write | Administrative note |
| POST `/api/leads/import` | leads:import | CSV `preview` then `commit` |
| GET `/api/leads/export` | leads:export | Audited, formula-safe CSV |
| GET/POST `/api/contacts`, PATCH `/api/contacts/[id]`, POST `/api/contacts/merge` | leads:read/write, contacts:merge | Contacts, preferences/consent, confirmed merge |
| GET `/api/conversations`, GET/PATCH `/api/conversations/[id]` | inbox:read / inbox:reply | List, incremental messages (`?after=`), status/assignment/read |
| POST `/api/conversations/[id]/messages` | inbox:reply | Human reply (takes over from AI) or internal note; messaging policy enforced |
| POST `/api/conversations/[id]/handover` | inbox:reply / handover:resolve | Request, resolve (optionally reactivate AI), reactivate AI |
| POST `/api/conversations/[id]/draft` | inbox:reply | AI draft (never auto-sent) |
| GET/POST `/api/services`, PATCH `/api/services/[id]` | any member / services:manage | Service catalog |
| GET/POST `/api/appointments` | appointments:read / write | List by range / transactional booking |
| GET `/api/appointments/availability` | appointments:read | Slots for service + branch (+ provider) |
| GET `/api/appointments/[id]`, POST `…/reschedule` · `…/cancel` · `…/status` | appointments:read / write | Atomic reschedule (original kept on conflict), cancel, status transitions |
| POST `/api/chat/session`, POST `/api/chat/message`, GET `/api/chat/messages` | widget session token (Bearer), origin allowlist | Website chat |
| POST `/api/ai/playground`, PATCH `/api/ai/config` | ai:playground / ai:configure | Test conversations; AI settings (tone-only instructions, budgets) |
| GET/POST `/api/knowledge`, PATCH `/api/knowledge/[id]`, POST `/api/knowledge/search` | knowledge:write / publish | Drafts, versions, review/publish/archive, retrieval preview |
| GET `/api/analytics` (`format=json|csv`) | analytics:view / export | KPIs, series, breakdowns, automation & AI stats |
| GET `/api/automations`, PATCH `/api/automations/[id]` | automations:view / configure | Workflows; enable/disable; executor (`N8N` only for job-claiming workflows: 422 `VALIDATION_FAILED` otherwise) |
| POST `/api/automations/[id]/retry` (id = job id), POST `/api/automations/run` | automations:retry | Manual retry; org-scoped scheduler tick |
| PATCH `/api/follow-ups/[id]` | followups:manage | approve, complete, retry, cancel |
| GET `/api/notifications`, POST `/api/notifications/read` | session | Role-targeted notifications |
| GET `/api/integrations/health` | integrations:view | Saved state vs verified connectivity (no secrets) |
| PUT/POST `/api/settings/integrations/[provider]` | integrations:manage | Save config/encrypted secret · connectivity check |
| `/api/settings/organization` · `retention` · `invitations` · `members/[userId]` · `templates/[id]` · `branches/[id]/hours` | settings/team/privacy permissions | Settings |
| GET `/api/privacy/contacts/[id]/export`, POST `…/erase` | privacy:manage | Data export (JSON), erasure by anonymization |
| GET/POST `/api/webhooks/whatsapp` | Meta verify token / X-Hub-Signature-256 | WhatsApp Cloud API |
| GET/POST `/api/webhooks/social` | Meta signature | Messenger / Instagram (not live-tested) |
| POST `/api/webhooks/email` · `/api/webhooks/n8n` | HMAC | Inbound email events · n8n execution reports |
| POST `/api/internal/scheduler` | Bearer CRON_SECRET | Enqueue scheduled scans, run due jobs, clean up demos |
| POST `/api/internal/jobs/claim` · `…/execute` · `…/complete` | HMAC | External executor (n8n) |
| POST `/api/internal/events` · `/api/internal/messages` | HMAC | Allow-listed events · normalized inbound messages |

## Metric definitions (analytics)
| Metric | Definition |
|---|---|
| Lead-to-booking conversion | distinct non-archived leads created in range that have an appointment that reached CONFIRMED (CONFIRMED/CHECKED_IN/COMPLETED/NO_SHOW) ÷ distinct non-archived leads created in range |
| No-show rate | NO_SHOW ÷ (COMPLETED + NO_SHOW), appointments starting in range |
| Cancellation rate | CANCELLED ÷ all appointments starting in range |
| AI resolution rate | conversations resolved without human handling ÷ all conversations resolved in range |
| Handover rate | conversations with ≥1 handover ÷ conversations created in range |
| Automation success rate | SUCCEEDED ÷ (SUCCEEDED + FAILED) executions started in range (pending/running/skipped excluded) |
| First response time | average of `first_response_at − first inbound message time`, conversations created in range |
Empty denominators return `null` and render as "—". Seeded data is synthetic and labeled as such.

## Example requests (fake secrets)
```bash
curl -s -X POST http://localhost:3000/api/internal/scheduler -H "Authorization: Bearer example-cron-secret"
```
```bash
BODY='{"workerId":"n8n-wf03","limit":5,"jobTypes":["appointment_confirmation"]}'; TS=$(date +%s); SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac 'example-internal-secret' -hex | sed 's/^.* //'); curl -s -X POST http://localhost:3000/api/internal/jobs/claim -H "content-type: application/json" -H "x-clinicflow-timestamp: $TS" -H "x-clinicflow-signature: sha256=$SIG" -d "$BODY"
```
```bash
curl -s "http://localhost:3000/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=example-verify-token&hub.challenge=12345"
```
