-- ClinicFlow AI — tenancy, organizations, branches, staff, providers, services.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 120),
  preferred_locale text not null default 'en' check (preferred_locale in ('en', 'ar')),
  avatar_url text check (avatar_url is null or avatar_url ~ '^https://'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  legal_name text,
  country_code char(2) not null default 'AE',
  default_currency char(3) not null default 'AED',
  timezone text not null default 'Asia/Dubai',
  default_locale text not null default 'en' check (default_locale in ('en', 'ar')),
  supported_locales text[] not null default array['en', 'ar'],
  is_demo boolean not null default false,
  demo_expires_at timestamptz,
  onboarding_completed_at timestamptz,
  settings jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','CLINICIAN','MARKETER','VIEWER')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','SUSPENDED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index organization_memberships_user_idx on public.organization_memberships (user_id) where status = 'ACTIVE';

create table public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null check (role in ('ADMIN','MANAGER','RECEPTIONIST','AGENT','CLINICIAN','MARKETER','VIEWER')),
  token_hash text not null unique,
  invited_by uuid references auth.users (id) on delete set null,
  status text not null default 'PENDING' check (status in ('PENDING','ACCEPTED','REVOKED','EXPIRED')),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index organization_invitations_pending_uq
  on public.organization_invitations (organization_id, lower(email)) where status = 'PENDING';

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 120),
  name_ar text,
  address text,
  address_ar text,
  city text not null default 'Dubai',
  phone text,
  email text,
  map_url text check (map_url is null or map_url ~ '^https://'),
  timezone text not null default 'Asia/Dubai',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.branch_operating_hours (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  opens_at time,
  closes_at time,
  is_closed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, branch_id) references public.branches (organization_id, id) on delete cascade,
  unique (branch_id, weekday),
  check (is_closed or (opens_at is not null and closes_at is not null and opens_at < closes_at))
);

create table public.branch_holidays (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  holiday_date date not null,
  name text not null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, branch_id) references public.branches (organization_id, id) on delete cascade,
  unique (branch_id, holiday_date)
);

create table public.clinic_staff (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  display_name text not null,
  job_title text not null,
  email text,
  branch_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, branch_id) references public.branches (organization_id, id)
);

create table public.providers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  staff_id uuid,
  display_name text not null,
  display_name_ar text,
  title text not null, -- administrative title only (e.g. "Consultant"), no invented qualifications
  primary_branch_id uuid not null,
  color text not null default '#0F766E' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, primary_branch_id) references public.branches (organization_id, id),
  foreign key (organization_id, staff_id) references public.clinic_staff (organization_id, id)
);

create table public.provider_availability (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  provider_id uuid not null,
  branch_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time not null,
  break_starts_at time,
  break_ends_at time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, provider_id) references public.providers (organization_id, id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches (organization_id, id) on delete cascade,
  check (starts_at < ends_at),
  check ((break_starts_at is null) = (break_ends_at is null)),
  check (break_starts_at is null or (break_starts_at >= starts_at and break_ends_at <= ends_at and break_starts_at < break_ends_at)),
  unique (provider_id, weekday, branch_id)
);

create table public.provider_time_off (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  provider_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text, -- administrative only
  created_at timestamptz not null default now(),
  foreign key (organization_id, provider_id) references public.providers (organization_id, id) on delete cascade,
  check (starts_at < ends_at)
);
create index provider_time_off_range_idx on public.provider_time_off using gist (provider_id, tstzrange(starts_at, ends_at));

create table public.services (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 120),
  name_ar text,
  slug text not null check (slug ~ '^[a-z0-9-]{2,80}$'),
  description text not null default '',
  description_ar text,
  category text not null check (category in ('DERMATOLOGY','AESTHETIC','LASER','SKIN_CARE','DENTAL','GENERAL')),
  admin_faq jsonb not null default '[]'::jsonb,
  requires_consultation boolean not null default true,
  duration_minutes integer not null check (duration_minutes between 5 and 480),
  buffer_minutes integer not null default 10 check (buffer_minutes between 0 and 120),
  price_min_fils integer check (price_min_fils is null or price_min_fils >= 0),
  price_max_fils integer check (price_max_fils is null or price_max_fils >= 0),
  currency char(3) not null default 'AED',
  price_is_approved boolean not null default false,
  is_active boolean not null default true,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, slug),
  check (price_min_fils is null or price_max_fils is null or price_min_fils <= price_max_fils)
);

create table public.service_branches (
  organization_id uuid not null,
  service_id uuid not null,
  branch_id uuid not null,
  primary key (service_id, branch_id),
  foreign key (organization_id, service_id) references public.services (organization_id, id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches (organization_id, id) on delete cascade
);

create table public.provider_services (
  organization_id uuid not null,
  provider_id uuid not null,
  service_id uuid not null,
  primary key (provider_id, service_id),
  foreign key (organization_id, provider_id) references public.providers (organization_id, id) on delete cascade,
  foreign key (organization_id, service_id) references public.services (organization_id, id) on delete cascade
);

-- Isolated public demo workspaces.
create table public.demo_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  ip_hash text not null,
  expires_at timestamptz not null,
  ai_requests_used integer not null default 0,
  ai_requests_limit integer not null default 60,
  created_at timestamptz not null default now()
);
create index demo_sessions_expires_idx on public.demo_sessions (expires_at);

-- Server-only tables.
create table private.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  user_agent_hash text
);
create index auth_sessions_user_idx on private.auth_sessions (user_id);

create table private.auth_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  purpose text not null check (purpose in ('EMAIL_VERIFICATION','PASSWORD_RESET')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table private.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (bucket, window_start)
);

do $$
declare t text;
begin
  foreach t in array array[
    'public.profiles','public.organizations','public.organization_memberships','public.organization_invitations',
    'public.branches','public.branch_operating_hours','public.clinic_staff','public.providers',
    'public.provider_availability','public.services'
  ] loop
    perform app.attach_updated_at(t::regclass);
  end loop;
end $$;
