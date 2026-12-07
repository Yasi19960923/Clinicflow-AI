# Database

PostgreSQL 16 with `pgcrypto`, `btree_gist`, `vector` (pgvector) and `pg_trgm`. Migrations are forward-only SQL files in `supabase/migrations/` and are compatible with hosted Supabase. TypeScript row types are generated into `lib/database/types.ts` with `pnpm db:types` (55 tables at the time of writing).

## Migrations
| File | Contents |
|---|---|
| `…000100_extensions_and_helpers` | Extensions, `app` (security helpers) and `private` (server-only) schemas, `updated_at` trigger helper |
| `…000200_tenancy` | profiles, organizations, memberships, invitations, branches + hours + holidays, clinic_staff, providers + availability + time off, services + branch/provider links, demo_sessions, `private.auth_sessions`, `private.auth_tokens`, `private.rate_limits` |
| `…000300_crm` | contacts, contact_preferences, consent_events, leads (+ reference sequence), lead_stage_history, lead_score_events, lead_notes, tags, lead_tags, follow_up_tasks |
| `…000400_conversations_appointments` | conversations, messages, message_delivery_events, conversation_assignments, human_handovers, communication_templates, appointments (exclusion constraint), appointment_status_history, booking_confirmations |
| `…000500_knowledge_ai_automation` | knowledge documents/versions/chunks (vector(1536), HNSW, tsvector), ai_configurations, ai_prompt_versions, ai_interactions, ai_usage_events, ai_evaluation_results, integration_connections, external_record_mappings, automation_workflows, outbox_events, automation_executions, jobs, webhook_events, notifications (+ reads), audit_logs (append-only trigger), retention_policies, widget_sessions, mock_email_outbox |
| `…000600_rls` | Security-definer helpers `app.is_member`, `app.has_role`, `app.member_role`, `app.shares_org_with` (fixed `search_path`, no dynamic SQL, EXECUTE granted only to API roles), deny-by-default RLS + `FORCE ROW LEVEL SECURITY` on every table, role-specific policies, column-level protection of `encrypted_secrets`, grants |
| `…000700_defaults_and_realtime` | Human-readable references (`L-000123`, `A-000123`), `supabase_realtime` publication |
| `…000800_conversation_pending_actions` | Server-held AI pending actions + unknown-intent streak |
| `20261203000100_ai_spend_ledger` | `private.ai_spend_days` / `private.ai_spend_reservations`: deployment-wide atomic AI spend ledger (service role only) |
| `20261204000100_knowledge_embedding_space` | `knowledge_chunks.embedding_provider` / `embedding_dimensions` / `embedding_version` (with `embedding_model`: the chunk's embedding space), backfill, check constraint (known provider, dimensions = `vector_dims(embedding)`), space index |
| `20261207000100_ai_org_budgets` | Per-organization AI budgets (service role only): `private.ai_budget_periods` (explicit `[start, end)` billing periods, allocated vs committed micro-USD, no-overlap exclusion), append-only `private.ai_budget_adjustments` (idempotency key) and `private.ai_budget_audit`, `private.ai_platform_controls` (live-AI kill switch), `ai_spend_reservations.budget_period_id` (composite tenant FK to the organization's own period; pre-existing rows marked `pre_budget`; check that every new organization reservation names a period). See `docs/commercial-ai-billing.md` |
| `20261205000100_automation_executor_policy` | Trigger `app.enforce_workflow_executor()` on `automation_workflows`: rejects assigning the `N8N` executor to built-in-only workflows (WF01, WF04, WF06, WF09, WF10, `system_retention`) on any write path; existing rows are not modified |

**Strategy:** never edit an applied migration; add a new one. Locally, `pnpm db:migrate` tracks applied versions in `cf_meta.schema_migrations`; on Supabase use `supabase db push`. Switching between providers or models of the same dimension (1536) needs no migration: each chunk records its embedding space, retrieval only compares vectors in the querying provider's space, and the scheduler re-indexes stale documents (`features/knowledge-base/rebuild.ts`). Changing the dimension still requires a new migration altering `knowledge_chunks.embedding`.

## Entity relationships (core)
```mermaid
erDiagram
  organizations ||--o{ organization_memberships : has
  organizations ||--o{ branches : has
  organizations ||--o{ services : offers
  organizations ||--o{ providers : employs
  branches ||--o{ branch_operating_hours : opens
  providers ||--o{ provider_availability : works
  providers ||--o{ provider_services : performs
  services ||--o{ provider_services : "performed by"
  services ||--o{ service_branches : "available at"
  organizations ||--o{ contacts : has
  contacts ||--o{ contact_preferences : "consents per channel"
  contacts ||--o{ consent_events : "history"
  contacts ||--o{ leads : becomes
  leads ||--o{ lead_stage_history : tracks
  leads ||--o{ lead_score_events : "explains score"
  leads ||--o{ follow_up_tasks : schedules
  contacts ||--o{ conversations : "talks on channel"
  conversations ||--o{ messages : contains
  messages ||--o{ message_delivery_events : "delivery states"
  conversations ||--o{ human_handovers : escalates
  contacts ||--o{ appointments : books
  appointments }o--|| services : for
  appointments }o--|| providers : with
  appointments }o--|| branches : at
  appointments ||--o{ appointment_status_history : tracks
  organizations ||--o{ knowledge_documents : owns
  knowledge_documents ||--o{ knowledge_document_versions : versions
  knowledge_documents ||--o{ knowledge_chunks : "indexed as"
  organizations ||--o{ automation_workflows : defines
  automation_workflows ||--o{ automation_executions : runs
  organizations ||--o{ outbox_events : emits
  organizations ||--o{ jobs : queues
  organizations ||--o{ audit_logs : records
```

## Integrity rules
- **Tenant-aware foreign keys:** child tables reference parents through `(organization_id, id)` composite FKs (every parent has `unique (organization_id, id)`), so a row can never link to another tenant's record — enforced by the database even for privileged code. Tested in `supabase/tests/01_tenant_isolation.sql`.
- **Double booking:** `appointments_no_provider_overlap EXCLUDE USING gist (provider_id WITH =, tstzrange(starts_at, blocked_until, '[)') WITH &&) WHERE status IN (active statuses)`. `blocked_until = ends_at + service buffer`. Cancelled / completed / no-show appointments do not block.
- **Idempotency & dedup:** `messages (organization_id, external_message_id)` and `(organization_id, idempotency_key)`; `webhook_events (provider, dedup_key)`; `jobs (organization_id, dedup_key)`; `outbox_events (organization_id, idempotency_key)`; `notifications (organization_id, dedup_key)`; `message_delivery_events (organization_id, dedup_key)`; `appointments (organization_id, idempotency_key)`.
- **One active handover per conversation:** partial unique index on `human_handovers (conversation_id) WHERE status IN ('PENDING','ASSIGNED')`.
- **One open conversation per contact and channel:** partial unique index.
- **One scoring rule per lead:** `lead_score_events (lead_id, rule_key)` (manual overrides use unique `MANUAL_OVERRIDE:<uuid>` keys).
- **Audit logs** are append-only (`BEFORE UPDATE` trigger raises; no UPDATE/DELETE grants or policies).
- **Money:** `price_min_fils` / `price_max_fils` integers (1 AED = 100 fils); `currency` char(3) default AED.
- **Time:** all instants are `timestamptz`; weekly schedules are local `time` values interpreted in the branch timezone (default Asia/Dubai).

## Deletion & archive policy
| Entity | Policy |
|---|---|
| Leads, contacts | Archive (`archived_at`); contacts merged via `merged_into_id` (kept for audit); erasure = anonymization |
| Appointments | Never deleted; status transitions with history |
| Knowledge documents | `ARCHIVED` status; chunks deactivated |
| Messages | Retained per `retention_policies.message_retention_days` (enforced by the daily `retention_purge` job — see privacy doc) |
| Organizations | Demo organizations are deleted on expiry (cascades to all tenant data) |
| Audit logs | Append-only; removed only by organization deletion |

## Indexes (selection)
Organization IDs on every tenant table; `leads (organization_id, stage)`, `(organization_id, created_at desc)`, `(organization_id, source)`; `messages (conversation_id, created_at, id)`; `appointments (organization_id, starts_at)` and the GiST exclusion index; `jobs (executor, status, run_at)` for claiming; `webhook_events (provider, dedup_key)`; `knowledge_chunks` HNSW (`vector_cosine_ops`) and GIN (`tsvector`); `contacts` trigram on name; `ai_interactions`, `ai_usage_events`, `automation_executions`, `audit_logs` by `(organization_id, created_at desc)`.

## RLS role matrix (tables → roles)
| Data | Read | Write |
|---|---|---|
| Catalog (branches, providers, services, hours, templates) | all members | OWNER, ADMIN, MANAGER |
| Contacts, leads, scoring, consent | all members | OWNER, ADMIN, MANAGER, RECEPTIONIST, AGENT |
| Conversations & messages | all except MARKETER | + CLINICIAN may reply |
| Appointments | all members | OWNER, ADMIN, MANAGER, RECEPTIONIST, AGENT |
| Knowledge documents | all members | OWNER, ADMIN, MANAGER, MARKETER (publish: server-side manager check) |
| AI configuration | all members | OWNER, ADMIN |
| AI interactions/usage, jobs, outbox, executions | OWNER, ADMIN, MANAGER (+VIEWER executions) | system only |
| Integrations | OWNER, ADMIN, MANAGER (secrets column never readable) | OWNER, ADMIN (limited columns) |
| Audit logs | OWNER, ADMIN, MANAGER | append own entries only |
| Widget sessions, private.* | none (service only) | service only |
