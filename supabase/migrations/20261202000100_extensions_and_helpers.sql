-- ClinicFlow AI — extensions, schemas and generic helpers.
create extension if not exists pgcrypto;
create extension if not exists btree_gist;
create extension if not exists vector;
create extension if not exists pg_trgm;

-- `app` holds security helper functions used by RLS policies.
create schema if not exists app;
grant usage on schema app to authenticated, service_role;

-- `private` holds server-only tables (sessions, rate limits, one-time tokens).
-- It is never exposed to API roles.
create schema if not exists private;
revoke all on schema private from public;

create or replace function app.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Attach the updated_at trigger to every table that has an updated_at column.
create or replace function app.attach_updated_at(target regclass) returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format(
    'create trigger set_updated_at before update on %s for each row execute function app.set_updated_at()',
    target
  );
end;
$$;
revoke execute on function app.attach_updated_at(regclass) from public;
