-- Private live-AI showcase: convert ONE fresh, unexpired public sandbox into a permanent private organization owned by
-- an existing, email-confirmed account. Operator procedure (docs/live-ai-and-n8n-verification.md §3.2), rehearsed by
-- tests/integration/showcase-conversion.test.ts against a local database. Run on a hosted database ONLY with the
-- owner's explicit approval for that run.
--
-- Placeholders in the declare block (double-underscore names, replaced before running): the sandbox id (uuid), the
-- owner's email, and the showcase slug (^[a-z0-9][a-z0-9-]{1,62}$, not guessable). All-or-nothing: any failed guard raises and nothing
-- changes. `auth.users` is only READ (the Supabase-managed auth schema is never written).
--
-- What changes, and why it is safe for the sandbox lifecycle:
--  * organizations.is_demo := false, demo_expires_at := null. Cleanup (features/demo/session.ts cleanupExpiredDemos)
--    deletes only `is_demo and demo_expires_at < now()`, and sandbox reset refuses non-demo organizations.
--  * The visitor (the sandbox OWNER, the only member who has a session) loses its membership, its demo_sessions row
--    and every app session (private.auth_sessions): the browser that opened the sandbox can no longer reach it.
--  * The seeded staff members stay: they are passwordless synthetic identities (@staff.clinicflow.example) that cannot
--    sign in, and the synthetic leads, conversations and assignments refer to them.
--  * The owner account becomes OWNER. Live AI is still OFF until the id is added to LIVE_AI_ORGANIZATION_IDS.
do $$
declare
  v_org   constant uuid := '__SANDBOX_ID__';
  v_email constant text := '__OWNER_EMAIL__';
  v_slug  constant text := '__SHOWCASE_SLUG__';
  v_owner uuid;
  v_visitor uuid;
  n int;
begin
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then raise exception 'invalid showcase slug'; end if;

  select id into v_owner from auth.users where lower(email) = lower(v_email) and email_confirmed_at is not null;
  if v_owner is null then raise exception 'owner account not found or email not confirmed'; end if;
  if exists (select 1 from demo_sessions where user_id = v_owner) then raise exception 'owner account is a demo visitor'; end if;

  -- The sandbox must still be a live sandbox with at least 30 minutes left, so cleanup cannot race the conversion.
  select user_id into v_visitor from demo_sessions where organization_id = v_org;
  if v_visitor is null then raise exception 'no demo session for this sandbox'; end if;
  perform 1 from organizations where id = v_org and is_demo and demo_expires_at > now() + interval '30 minutes' and archived_at is null for update;
  if not found then raise exception 'not an unexpired sandbox with at least 30 minutes left'; end if;

  update organizations
     set is_demo = false, demo_expires_at = null, slug = v_slug,
         name = 'Nova Aesthetic Clinic (private showcase)', legal_name = 'Nova Aesthetic Clinic (fictional)'
   where id = v_org;

  delete from organization_memberships where organization_id = v_org and user_id = v_visitor;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'visitor membership not found'; end if;
  delete from demo_sessions where organization_id = v_org;
  delete from private.auth_sessions where user_id = v_visitor;

  insert into organization_memberships (organization_id, user_id, role) values (v_org, v_owner, 'OWNER');
end $$;
