-- =====================================================================
-- LOCAL DEVELOPMENT SHIM — DO NOT APPLY TO A HOSTED SUPABASE PROJECT.
--
-- Hosted Supabase already provides the roles, the `auth` schema,
-- `auth.users`, `auth.uid()` and `auth.jwt()`. This file recreates the
-- minimal subset ClinicFlow AI's migrations depend on so that the same
-- migrations (and the same RLS policies) run against a plain PostgreSQL
-- 16 server in local development and CI.
-- =====================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  encrypted_password text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  is_anonymous boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Mirrors Supabase: claims are provided per transaction through the
-- `request.jwt.claims` setting (exactly how PostgREST does it).
create or replace function auth.jwt() returns jsonb
language sql stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

create or replace function auth.role() returns text
language sql stable
as $$
  select coalesce(auth.jwt() ->> 'role', 'anon')
$$;

grant execute on function auth.jwt(), auth.uid(), auth.role() to anon, authenticated, service_role;

-- Local mode only: ClinicFlow's built-in local auth provider (used when
-- Supabase Auth is not configured) manages users through service_role.
-- On hosted Supabase, users are created through the GoTrue Admin API instead.
grant select, insert, update, delete on auth.users to service_role;
grant select (id, email) on auth.users to authenticated;
