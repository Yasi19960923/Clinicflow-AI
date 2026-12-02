-- ClinicFlow AI — contacts, consent, leads, scoring, notes, tags, follow-ups.

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 120),
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'ar')),
  preferred_channel text check (preferred_channel in ('WEBSITE','WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','PHONE')),
  whatsapp_wa_id text,
  instagram_id text,
  facebook_psid text,
  last_inbound_at timestamptz,
  merged_into_id uuid,
  is_synthetic boolean not null default true,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, merged_into_id) references public.contacts (organization_id, id)
);
create unique index contacts_org_phone_uq on public.contacts (organization_id, phone_e164)
  where phone_e164 is not null and archived_at is null and merged_into_id is null;
create unique index contacts_org_wa_uq on public.contacts (organization_id, whatsapp_wa_id)
  where whatsapp_wa_id is not null and merged_into_id is null;
create index contacts_org_email_idx on public.contacts (organization_id, lower(email));
create index contacts_name_trgm_idx on public.contacts using gin (full_name gin_trgm_ops);

-- One row per contact per channel. Proactive messaging requires opted_in and not opted_out.
create table public.contact_preferences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  contact_id uuid not null,
  channel text not null check (channel in ('WEBSITE','WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','PHONE')),
  marketing_opt_in boolean not null default false,
  service_messages_opt_in boolean not null default true,
  opted_out_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id) on delete cascade,
  unique (contact_id, channel)
);

create table public.consent_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  contact_id uuid not null,
  channel text not null,
  event_type text not null check (event_type in ('OPT_IN','OPT_OUT','SERVICE_OPT_IN','SERVICE_OPT_OUT','PRIVACY_NOTICE_SHOWN')),
  source text not null, -- e.g. 'whatsapp_keyword', 'widget', 'staff'
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id) on delete cascade
);
create index consent_events_contact_idx on public.consent_events (contact_id, created_at desc);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  reference text not null, -- human-friendly ID, e.g. L-000123
  contact_id uuid not null,
  branch_id uuid,
  service_id uuid,
  assigned_to uuid references auth.users (id) on delete set null,
  source text not null check (source in ('WHATSAPP','WEBSITE','INSTAGRAM','FACEBOOK','EMAIL','PHONE','WALK_IN','GOOGLE_ADS','META_ADS','REFERRAL','MANUAL')),
  stage text not null default 'NEW' check (stage in ('NEW','CONTACTED','QUALIFIED','APPOINTMENT_REQUESTED','BOOKED','ATTENDED','CONVERTED','LOST')),
  score smallint not null default 0 check (score between 0 and 100),
  score_override smallint check (score_override between 0 and 100),
  lost_reason text,
  communication_preference text check (communication_preference in ('WEBSITE','WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','PHONE')),
  last_interaction_at timestamptz,
  next_follow_up_at timestamptz,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, reference),
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id),
  foreign key (organization_id, branch_id) references public.branches (organization_id, id),
  foreign key (organization_id, service_id) references public.services (organization_id, id)
);
create index leads_org_stage_idx on public.leads (organization_id, stage) where archived_at is null;
create index leads_org_created_idx on public.leads (organization_id, created_at desc);
create index leads_org_source_idx on public.leads (organization_id, source);
create index leads_contact_idx on public.leads (contact_id);
create index leads_assigned_idx on public.leads (organization_id, assigned_to);

create sequence public.lead_reference_seq;

create table public.lead_stage_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  lead_id uuid not null,
  from_stage text,
  to_stage text not null,
  changed_by uuid references auth.users (id) on delete set null,
  change_source text not null default 'USER' check (change_source in ('USER','AI','AUTOMATION','SYSTEM','IMPORT')),
  created_at timestamptz not null default now(),
  foreign key (organization_id, lead_id) references public.leads (organization_id, id) on delete cascade
);
create index lead_stage_history_lead_idx on public.lead_stage_history (lead_id, created_at);
create index lead_stage_history_org_idx on public.lead_stage_history (organization_id, to_stage, created_at);

create table public.lead_score_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  lead_id uuid not null,
  rule_key text not null,
  points smallint not null,
  reason text not null,
  score_after smallint not null check (score_after between 0 and 100),
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, lead_id) references public.leads (organization_id, id) on delete cascade,
  unique (lead_id, rule_key) -- each scoring rule applies at most once per lead ("MANUAL_OVERRIDE:*" keys are unique per event)
);

create table public.lead_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  lead_id uuid not null,
  author_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  foreign key (organization_id, lead_id) references public.leads (organization_id, id) on delete cascade
);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text not null default '#64748B',
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.lead_tags (
  organization_id uuid not null,
  lead_id uuid not null,
  tag_id uuid not null,
  primary key (lead_id, tag_id),
  foreign key (organization_id, lead_id) references public.leads (organization_id, id) on delete cascade,
  foreign key (organization_id, tag_id) references public.tags (organization_id, id) on delete cascade
);

create table public.follow_up_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  lead_id uuid,
  contact_id uuid not null,
  appointment_id uuid,
  kind text not null default 'LEAD_FOLLOW_UP' check (kind in ('LEAD_FOLLOW_UP','NO_SHOW_RECOVERY','STAFF_TASK','CALLBACK')),
  sequence_step smallint not null default 1 check (sequence_step between 1 and 10),
  channel text not null check (channel in ('WEBSITE','WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','PHONE')),
  template_key text,
  title text not null,
  assigned_to uuid references auth.users (id) on delete set null,
  status text not null default 'SCHEDULED' check (status in ('SCHEDULED','PENDING_APPROVAL','SENT','COMPLETED','CANCELLED','FAILED','SKIPPED')),
  requires_approval boolean not null default false,
  due_at timestamptz not null,
  completed_at timestamptz,
  skip_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, lead_id) references public.leads (organization_id, id) on delete cascade,
  foreign key (organization_id, contact_id) references public.contacts (organization_id, id) on delete cascade
);
create index follow_up_tasks_due_idx on public.follow_up_tasks (organization_id, status, due_at);
create unique index follow_up_tasks_seq_uq on public.follow_up_tasks (lead_id, kind, sequence_step)
  where lead_id is not null and status <> 'CANCELLED';

do $$
declare t text;
begin
  foreach t in array array['public.contacts','public.contact_preferences','public.leads','public.follow_up_tasks'] loop
    perform app.attach_updated_at(t::regclass);
  end loop;
end $$;
