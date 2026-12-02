-- ClinicFlow AI — conversations, messages, handovers, templates, appointments.

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contact_id uuid not null,
  lead_id uuid,
  channel text not null check (channel in ('WEBSITE','WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK')),
  status text not null default 'OPEN' check (status in ('OPEN','WAITING_FOR_CUSTOMER','HUMAN_HANDOVER','ASSIGNED','RESOLVED','ARCHIVED')),
  -- AI ownership lock: when 'HUMAN', automated replies are blocked (enforced in the
  -- send path with SELECT ... FOR UPDATE on this row).
  owner_type text not null default 'AI' check (owner_type in ('AI','HUMAN')),
  assigned_to uuid references auth.users (id) on delete set null,
  priority text not null default 'NORMAL' check (priority in ('LOW','NORMAL','HIGH','URGENT')),
  subject text,
  summary text,
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz,
  last_message_preview text,
  last_inbound_at timestamptz,
  first_response_at timestamptz,
  resolved_at timestamptz,
  resolved_by_ai boolean,
  external_thread_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id) on delete cascade,
  foreign key (organization_id, lead_id) references public.leads (organization_id, id) on delete set null (lead_id)
);
create index conversations_org_status_idx on public.conversations (organization_id, status, last_message_at desc);
create index conversations_contact_idx on public.conversations (contact_id);
create unique index conversations_open_per_channel_uq on public.conversations (organization_id, contact_id, channel)
  where status not in ('RESOLVED','ARCHIVED');

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  conversation_id uuid not null,
  direction text not null check (direction in ('INBOUND','OUTBOUND','INTERNAL')),
  sender_type text not null check (sender_type in ('CUSTOMER','AI','AGENT','SYSTEM')),
  sender_user_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 4096),
  content_type text not null default 'TEXT' check (content_type in ('TEXT','TEMPLATE','NOTE','EVENT')),
  template_key text,
  language text check (language in ('en','ar')),
  -- delivery_source distinguishes provider-confirmed state from simulated state.
  delivery_status text not null default 'NONE' check (delivery_status in ('NONE','QUEUED','SENT','DELIVERED','READ','FAILED')),
  delivery_source text not null default 'INTERNAL' check (delivery_source in ('INTERNAL','PROVIDER','SIMULATED')),
  external_message_id text,
  idempotency_key text,
  ai_interaction_id uuid,
  correlation_id uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, conversation_id) references public.conversations (organization_id, id) on delete cascade,
  unique (organization_id, id)
);
create index messages_conversation_idx on public.messages (conversation_id, created_at, id);
create unique index messages_external_uq on public.messages (organization_id, external_message_id) where external_message_id is not null;
create unique index messages_idempotency_uq on public.messages (organization_id, idempotency_key) where idempotency_key is not null;

create table public.message_delivery_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  message_id uuid not null,
  status text not null check (status in ('QUEUED','SENT','DELIVERED','READ','FAILED')),
  source text not null check (source in ('PROVIDER','SIMULATED')),
  provider_timestamp timestamptz,
  error_code text,
  dedup_key text not null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, message_id) references public.messages (organization_id, id) on delete cascade,
  unique (organization_id, dedup_key)
);

create table public.conversation_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  conversation_id uuid not null,
  assigned_to uuid references auth.users (id) on delete set null,
  assigned_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, conversation_id) references public.conversations (organization_id, id) on delete cascade
);

create table public.human_handovers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  conversation_id uuid not null,
  reason text not null check (reason in ('CLINICAL_QUESTION','URGENT_HEALTH_CONCERN','COMPLAINT','CUSTOMER_REQUEST','UNVERIFIED_INFORMATION','FAILED_OPERATION','REPEATED_MISUNDERSTANDING','INTEGRATION_FAILURE','UNAUTHORIZED_REQUEST','AI_DISABLED','BUDGET_EXCEEDED')),
  status text not null default 'PENDING' check (status in ('PENDING','ASSIGNED','RESOLVED','CANCELLED')),
  priority text not null default 'NORMAL' check (priority in ('NORMAL','HIGH','URGENT')),
  summary text not null default '', -- minimal administrative summary
  requires_clinician boolean not null default false,
  assigned_to uuid references auth.users (id) on delete set null,
  requested_by text not null default 'AI' check (requested_by in ('AI','CUSTOMER','AGENT','SYSTEM')),
  resolved_by uuid references auth.users (id) on delete set null,
  resolution_note text,
  ai_reactivated boolean not null default false,
  created_at timestamptz not null default now(),
  assigned_at timestamptz,
  resolved_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (organization_id, conversation_id) references public.conversations (organization_id, id) on delete cascade
);
create unique index human_handovers_one_active_uq on public.human_handovers (conversation_id) where status in ('PENDING','ASSIGNED');
create index human_handovers_org_status_idx on public.human_handovers (organization_id, status, created_at);

create table public.communication_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_]{2,64}$'),
  purpose text not null check (purpose in ('APPOINTMENT_CONFIRMATION','APPOINTMENT_REMINDER','APPOINTMENT_RESCHEDULED','APPOINTMENT_CANCELLED','CONSULTATION_FOLLOW_UP','NO_SHOW_RECOVERY','QUICK_REPLY','OPT_OUT_CONFIRMATION')),
  channel text not null check (channel in ('WEBSITE','WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','ANY')),
  language text not null check (language in ('en','ar')),
  body text not null,
  -- For WhatsApp: the Meta-approved template name. NULL means NOT approved by Meta
  -- (example template only) and the live adapter refuses to send it outside the window.
  provider_template_name text,
  provider_approved boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, key, channel, language)
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  reference text not null,
  contact_id uuid not null,
  lead_id uuid,
  branch_id uuid not null,
  service_id uuid not null,
  provider_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  blocked_until timestamptz not null, -- ends_at + service buffer
  status text not null default 'REQUESTED' check (status in ('REQUESTED','PENDING_CONFIRMATION','CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW')),
  source_channel text not null default 'MANUAL' check (source_channel in ('WEBSITE','WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','PHONE','WALK_IN','MANUAL')),
  admin_notes text check (admin_notes is null or char_length(admin_notes) <= 1000), -- administrative notes only
  cancellation_reason text,
  rescheduled_from_id uuid,
  created_by uuid references auth.users (id) on delete set null,
  calendar_sync_status text not null default 'NOT_CONFIGURED' check (calendar_sync_status in ('NOT_CONFIGURED','PENDING','SYNCED','FAILED','SIMULATED')),
  external_calendar_event_id text,
  idempotency_key text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, reference),
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id),
  foreign key (organization_id, lead_id) references public.leads (organization_id, id) on delete set null (lead_id),
  foreign key (organization_id, branch_id) references public.branches (organization_id, id),
  foreign key (organization_id, service_id) references public.services (organization_id, id),
  foreign key (organization_id, provider_id) references public.providers (organization_id, id),
  check (starts_at < ends_at and ends_at <= blocked_until),
  -- Database-level double-booking protection: a provider cannot hold two active
  -- appointments whose (start, end + buffer) ranges overlap.
  constraint appointments_no_provider_overlap exclude using gist (
    provider_id with =,
    tstzrange(starts_at, blocked_until, '[)') with &&
  ) where (status in ('REQUESTED','PENDING_CONFIRMATION','CONFIRMED','CHECKED_IN'))
);
create index appointments_org_time_idx on public.appointments (organization_id, starts_at);
create index appointments_contact_idx on public.appointments (contact_id, starts_at desc);
create index appointments_org_status_idx on public.appointments (organization_id, status);
create unique index appointments_idempotency_uq on public.appointments (organization_id, idempotency_key) where idempotency_key is not null;
create sequence public.appointment_reference_seq;

create table public.appointment_status_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  appointment_id uuid not null,
  from_status text,
  to_status text not null,
  changed_by uuid references auth.users (id) on delete set null,
  change_source text not null default 'USER' check (change_source in ('USER','AI','AUTOMATION','SYSTEM')),
  note text,
  created_at timestamptz not null default now(),
  foreign key (organization_id, appointment_id) references public.appointments (organization_id, id) on delete cascade
);
create index appointment_status_history_appt_idx on public.appointment_status_history (appointment_id, created_at);

create table public.booking_confirmations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  appointment_id uuid not null,
  channel text not null,
  status text not null default 'QUEUED' check (status in ('QUEUED','SENT','FAILED','SKIPPED')),
  message_id uuid,
  created_at timestamptz not null default now(),
  foreign key (organization_id, appointment_id) references public.appointments (organization_id, id) on delete cascade
);

alter table public.follow_up_tasks
  add foreign key (organization_id, appointment_id) references public.appointments (organization_id, id) on delete cascade;

do $$
declare t text;
begin
  foreach t in array array['public.conversations','public.human_handovers','public.communication_templates','public.appointments'] loop
    perform app.attach_updated_at(t::regclass);
  end loop;
end $$;
