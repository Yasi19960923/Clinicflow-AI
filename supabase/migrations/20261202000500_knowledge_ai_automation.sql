-- ClinicFlow AI — knowledge base (RAG), AI configuration/usage, integrations,
-- automation (outbox + jobs), webhooks, notifications, audit logs.

create table public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  title text not null check (char_length(title) between 2 and 200),
  category text not null check (category in ('CLINIC_INFORMATION','BRANCH_LOCATIONS','OPENING_HOURS','SERVICES','ADMIN_FAQ','PRICING','CONSULTATION_POLICY','BOOKING_POLICY','CANCELLATION_POLICY','CONTACT_DETAILS','PATIENT_INFORMATION')),
  language text not null check (language in ('en','ar')),
  status text not null default 'DRAFT' check (status in ('DRAFT','IN_REVIEW','PUBLISHED','ARCHIVED')),
  current_version integer not null default 1,
  body text not null check (char_length(body) between 1 and 50000), -- Markdown / plain text only
  expires_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  approved_by uuid references auth.users (id) on delete set null,
  published_at timestamptz,
  usage_count integer not null default 0,
  index_status text not null default 'NOT_INDEXED' check (index_status in ('NOT_INDEXED','PENDING','INDEXED','FAILED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index knowledge_documents_org_status_idx on public.knowledge_documents (organization_id, status);

create table public.knowledge_document_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  document_id uuid not null,
  version integer not null,
  title text not null,
  body text not null,
  status text not null,
  edited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, document_id) references public.knowledge_documents (organization_id, id) on delete cascade,
  unique (document_id, version)
);

-- Embedding dimension is fixed by migration (1536 matches text-embedding-3-small
-- and the deterministic mock embedder). Changing models requires a new migration
-- and a re-index (see docs/database.md).
create table public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  document_id uuid not null,
  document_version integer not null,
  chunk_index integer not null,
  content text not null,
  language text not null,
  embedding vector(1536),
  embedding_model text,
  search_tsv tsvector generated always as (to_tsvector('simple', content)) stored,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (organization_id, document_id) references public.knowledge_documents (organization_id, id) on delete cascade,
  unique (document_id, document_version, chunk_index)
);
create index knowledge_chunks_org_idx on public.knowledge_chunks (organization_id) where is_active;
create index knowledge_chunks_tsv_idx on public.knowledge_chunks using gin (search_tsv);
create index knowledge_chunks_embedding_idx on public.knowledge_chunks using hnsw (embedding vector_cosine_ops);

create table public.ai_configurations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations (id) on delete cascade,
  ai_enabled boolean not null default true,
  assistant_name text not null default 'Flow Assistant',
  enabled_intents text[] not null default array[
    'greeting','clinic_information','service_inquiry','price_inquiry','opening_hours','location_inquiry',
    'appointment_booking','appointment_reschedule','appointment_cancellation','appointment_status',
    'human_support','complaint','clinical_question','urgent_health_concern','opt_out','unknown'],
  -- Organization tone/greeting text only. It is appended *after* the
  -- non-overridable safety policy and can never grant tools or permissions.
  custom_instructions text not null default '' check (char_length(custom_instructions) <= 2000),
  default_language text not null default 'en' check (default_language in ('en','ar')),
  daily_request_budget integer not null default 500 check (daily_request_budget between 0 and 100000),
  monthly_cost_budget_fils integer not null default 50000 check (monthly_cost_budget_fils >= 0),
  max_output_tokens integer not null default 600 check (max_output_tokens between 64 and 4000),
  handover_on_repeated_unknown smallint not null default 2 check (handover_on_repeated_unknown between 1 and 10),
  active_prompt_version_id uuid,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ai_prompt_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  base_prompt_version text not null, -- version of the code-owned safety prompt
  custom_instructions text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create table public.ai_interactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  conversation_id uuid,
  channel text,
  provider text not null check (provider in ('openai','mock')),
  model text not null,
  prompt_version text not null,
  intent text,
  detected_language text,
  safety_category text,
  requires_human boolean not null default false,
  handover_reason text,
  outcome text not null check (outcome in ('REPLIED','HANDOVER','REFUSED','ERROR','BLOCKED_BY_POLICY','BUDGET_EXCEEDED','AI_DISABLED')),
  tool_calls jsonb not null default '[]'::jsonb, -- tool names + status only, no arguments with PII
  source_document_ids uuid[] not null default '{}',
  retrieval_hits integer not null default 0,
  latency_ms integer,
  error_code text,
  is_playground boolean not null default false,
  correlation_id uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, conversation_id) references public.conversations (organization_id, id) on delete set null (conversation_id)
);
create index ai_interactions_org_created_idx on public.ai_interactions (organization_id, created_at desc);

create table public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  interaction_id uuid references public.ai_interactions (id) on delete cascade,
  provider text not null,
  model text not null,
  kind text not null check (kind in ('RESPONSE','EMBEDDING')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  -- Estimated cost in micro-USD; pricing assumption stored alongside for auditability.
  estimated_cost_micro_usd bigint not null default 0,
  pricing_assumption jsonb not null default '{}'::jsonb,
  usage_source text not null check (usage_source in ('PROVIDER_REPORTED','ESTIMATED','MOCK')),
  created_at timestamptz not null default now()
);
create index ai_usage_events_org_created_idx on public.ai_usage_events (organization_id, created_at desc);

create table public.ai_evaluation_results (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations (id) on delete cascade,
  run_id uuid not null,
  dataset_version text not null,
  provider text not null,
  model text not null,
  total_cases integer not null,
  passed_cases integer not null,
  failures jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null check (provider in ('WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','GOOGLE_CALENDAR','EXTERNAL_CRM','N8N','OPENAI')),
  status text not null default 'NOT_CONFIGURED' check (status in ('NOT_CONFIGURED','DEMO_MODE','CONNECTED','DEGRADED','ERROR')),
  mode text not null default 'MOCK' check (mode in ('MOCK','LIVE')),
  -- Non-secret configuration (e.g. phone number id, field mappings). Never secrets.
  config jsonb not null default '{}'::jsonb,
  -- AES-256-GCM encrypted secrets (server-side key INTEGRATION_ENCRYPTION_KEY); never returned to clients.
  encrypted_secrets text,
  secret_hint text, -- e.g. last 4 chars
  external_account_id text, -- e.g. WhatsApp phone_number_id, used to map webhooks to tenants
  last_checked_at timestamptz,
  last_error_code text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider)
);
create unique index integration_connections_external_uq on public.integration_connections (provider, external_account_id)
  where external_account_id is not null;

create table public.external_record_mappings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  entity_type text not null check (entity_type in ('CONTACT','LEAD','APPOINTMENT')),
  internal_id uuid not null,
  external_id text not null,
  sync_status text not null default 'SYNCED' check (sync_status in ('PENDING','SYNCED','FAILED','CONFLICT')),
  last_synced_at timestamptz,
  last_sync_origin text not null default 'INTERNAL' check (last_sync_origin in ('INTERNAL','EXTERNAL')), -- loop prevention
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, entity_type, internal_id),
  unique (organization_id, provider, entity_type, external_id)
);

create table public.automation_workflows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (key ~ '^wf[0-9]{2}_[a-z0-9_]+$'),
  name text not null,
  description text not null,
  trigger_description text not null,
  trigger_event_types text[] not null default '{}',
  schedule_description text,
  executor text not null default 'BUILT_IN' check (executor in ('BUILT_IN','N8N')),
  n8n_workflow_file text,
  is_enabled boolean not null default true,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, key)
);

create table public.outbox_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  event_type text not null check (event_type ~ '^[a-z_]+\.[a-z_]+$'),
  schema_version smallint not null default 1,
  aggregate_type text not null,
  aggregate_id uuid not null,
  correlation_id uuid not null default gen_random_uuid(),
  idempotency_key text not null,
  payload jsonb not null default '{}'::jsonb, -- minimal: IDs and non-sensitive fields only
  status text not null default 'PENDING' check (status in ('PENDING','DISPATCHED','FAILED')),
  dispatched_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);
create index outbox_events_pending_idx on public.outbox_events (status, created_at) where status = 'PENDING';

create table public.automation_executions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  workflow_id uuid not null,
  job_id uuid,
  trigger_event_id uuid references public.outbox_events (id) on delete set null,
  executor text not null check (executor in ('BUILT_IN','N8N','DEMO_MANUAL')),
  status text not null default 'RUNNING' check (status in ('RUNNING','SUCCEEDED','FAILED','SKIPPED','CANCELLED')),
  attempt integer not null default 1,
  correlation_id uuid,
  input_summary jsonb not null default '{}'::jsonb, -- redacted
  output_summary jsonb not null default '{}'::jsonb, -- redacted
  steps jsonb not null default '[]'::jsonb, -- execution timeline
  error_code text,
  error_message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  foreign key (organization_id, workflow_id) references public.automation_workflows (organization_id, id) on delete cascade
);
create index automation_executions_wf_idx on public.automation_executions (workflow_id, started_at desc);
create index automation_executions_org_idx on public.automation_executions (organization_id, started_at desc);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  job_type text not null check (job_type ~ '^[a-z_]+$'),
  workflow_key text,
  executor text not null default 'BUILT_IN' check (executor in ('BUILT_IN','N8N')),
  status text not null default 'PENDING' check (status in ('PENDING','PROCESSING','SUCCEEDED','FAILED','DEAD_LETTER','CANCELLED')),
  payload jsonb not null default '{}'::jsonb,
  dedup_key text not null,
  correlation_id uuid,
  attempts integer not null default 0,
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  run_at timestamptz not null default now(),
  locked_by text,
  lease_expires_at timestamptz,
  last_error_code text,
  last_error_message text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, dedup_key)
);
create index jobs_claim_idx on public.jobs (executor, status, run_at) where status in ('PENDING','FAILED','PROCESSING');
create index jobs_org_status_idx on public.jobs (organization_id, status, created_at desc);

alter table public.automation_executions add foreign key (job_id) references public.jobs (id) on delete set null;

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations (id) on delete cascade,
  provider text not null check (provider in ('WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','N8N','SIMULATOR')),
  event_kind text not null,
  dedup_key text not null,
  signature_valid boolean not null,
  status text not null default 'RECEIVED' check (status in ('RECEIVED','PROCESSED','IGNORED','FAILED')),
  payload jsonb not null, -- retained per retention policy; message bodies redacted after processing
  error_code text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, dedup_key)
);
create index webhook_events_org_idx on public.webhook_events (organization_id, received_at desc);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  recipient_user_id uuid references auth.users (id) on delete cascade, -- null = role-targeted
  recipient_roles text[] not null default '{}',
  category text not null check (category in ('NEW_LEAD','NEW_CONVERSATION','HUMAN_HANDOVER','APPOINTMENT_BOOKED','APPOINTMENT_CANCELLED','FOLLOW_UP_DUE','INTEGRATION_DISCONNECTED','AUTOMATION_FAILED','RETRY_EXHAUSTED','AI_BUDGET_LIMIT','DAILY_SUMMARY')),
  title text not null,
  body text not null default '',
  link_path text check (link_path is null or link_path ~ '^/[a-zA-Z0-9/_\-?=&]*$'),
  dedup_key text,
  created_at timestamptz not null default now()
);
create index notifications_org_created_idx on public.notifications (organization_id, created_at desc);
create unique index notifications_dedup_uq on public.notifications (organization_id, dedup_key) where dedup_key is not null;

create table public.notification_reads (
  notification_id uuid not null references public.notifications (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid references public.organizations (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_type text not null default 'USER' check (actor_type in ('USER','AI','AUTOMATION','SYSTEM','WEBHOOK')),
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb, -- redacted; never secrets or message content
  correlation_id uuid,
  ip_hash text,
  created_at timestamptz not null default now()
);
create index audit_logs_org_created_idx on public.audit_logs (organization_id, created_at desc);

-- Audit logs are append-only: updates are always rejected.
create or replace function app.prevent_audit_update() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs are append-only' using errcode = '42501';
end;
$$;
create trigger audit_logs_no_update before update on public.audit_logs
  for each row execute function app.prevent_audit_update();

create table public.retention_policies (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  message_retention_days integer not null default 365 check (message_retention_days between 7 and 3650),
  webhook_payload_retention_days integer not null default 30 check (webhook_payload_retention_days between 1 and 365),
  ai_interaction_retention_days integer not null default 90 check (ai_interaction_retention_days between 7 and 3650),
  audit_log_retention_days integer not null default 730 check (audit_log_retention_days between 90 and 3650),
  updated_at timestamptz not null default now()
);

-- Website widget sessions (anonymous, scoped to one org + one conversation).
create table public.widget_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contact_id uuid,
  conversation_id uuid,
  token_hash text not null unique,
  origin text,
  locale text not null default 'en' check (locale in ('en','ar')),
  message_count integer not null default 0,
  pending_action jsonb, -- server-held pending mutation awaiting explicit confirmation
  verified_contact boolean not null default false,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id) on delete cascade,
  foreign key (organization_id, conversation_id) references public.conversations (organization_id, id) on delete cascade
);

-- Mock outbound mailbox (demo email provider and local auth emails).
create table public.mock_email_outbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations (id) on delete cascade,
  to_address text not null,
  subject text not null,
  body text not null,
  purpose text not null,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['public.knowledge_documents','public.ai_configurations','public.integration_connections',
    'public.external_record_mappings','public.automation_workflows','public.jobs'] loop
    perform app.attach_updated_at(t::regclass);
  end loop;
end $$;
