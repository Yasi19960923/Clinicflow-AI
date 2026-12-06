-- Private live-AI showcase: convert ONE fresh, unexpired public sandbox into a permanent private organization owned by
-- an existing, email-confirmed account. Operator procedure (docs/live-ai-and-n8n-verification.md §3.2), rehearsed by
-- tests/integration/showcase-conversion.test.ts against a local database. Run on a hosted database ONLY with the
-- owner's explicit approval for that run.
--
-- Placeholders in the declare block (double-underscore names, replaced before running): the sandbox id (uuid), the
-- owner's email, and the showcase slug (^[a-z0-9][a-z0-9-]{1,62}$, not guessable). All-or-nothing: any failed guard raises and nothing
-- changes. `auth.users` is only READ (the Supabase-managed auth schema is never written).
--
-- What changes, and why it is safe for the sandbox lifecycle and for access:
--  * Concurrency: the block first locks organization_memberships and organization_invitations against writes
--    (SHARE ROW EXCLUSIVE, at most 5 s wait), so no request racing the conversion can add an invitation or
--    re-activate a membership behind its checks.
--  * organizations.is_demo := false, demo_expires_at := null. Cleanup (features/demo/session.ts cleanupExpiredDemos)
--    deletes only `is_demo and demo_expires_at < now()`, and sandbox reset refuses non-demo organizations.
--  * settings.privateShowcase := true. The anonymous website widget refuses the organization from now on
--    (features/conversations/widget.ts), before and after live AI is activated, and every existing widget session of
--    the sandbox is deleted, so old widget tokens stop working.
--  * Invitations: every PENDING invitation of the sandbox is REVOKED, so no invitation link sent while it was a
--    sandbox can be accepted (app/api/invitations/accept accepts only PENDING ones).
--  * Members: the conversion REFUSES to run if any member other than the visitor (the sandbox OWNER) and the seeded,
--    passwordless synthetic staff (@staff.clinicflow.example) exists, e.g. someone who accepted a sandbox invitation.
--  * The visitor loses its membership, its demo_sessions row and every app session (private.auth_sessions): the browser
--    that opened the sandbox can no longer reach it.
--  * The seeded staff memberships stay, because the synthetic leads, conversations and assignments refer to them, but
--    they are SUSPENDED (RLS, app.has_role and requireAuth only honour ACTIVE memberships) and their app sessions are
--    deleted. They have no password and an undeliverable reserved-domain email, so they cannot sign in either.
--  * Channels: the conversion REFUSES to run if any integration connection is LIVE or externally addressed
--    (external_account_id, or an email inboundAddress), so no WhatsApp, social or email webhook can route to it.
--  * The owner account becomes the only ACTIVE member (OWNER). Live AI is still OFF until the id is added to
--    LIVE_AI_ORGANIZATION_IDS.
do $$
declare
  v_org   constant uuid := '__SANDBOX_ID__';
  v_email constant text := '__OWNER_EMAIL__';
  v_slug  constant text := '__SHOWCASE_SLUG__';
  v_staff_domain constant text := '@staff.clinicflow.example';
  v_owner uuid;
  v_visitor uuid;
  n int;
begin
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then raise exception 'invalid showcase slug'; end if;

  -- Serialize with every in-flight membership or invitation write (any tenant, for the few milliseconds this block
  -- runs). A request the visitor started just before could otherwise pass its RLS check against the old memberships
  -- and commit after this block: a late invitation, or a re-activated staff membership. Writes already running
  -- finish first and are seen by the guards below; later ones wait, then run against the converted state, where the
  -- visitor is no longer a member. Reads are not blocked. Fails instead of waiting more than 5 s.
  perform set_config('lock_timeout', '5s', true);
  lock table public.organization_memberships, public.organization_invitations in share row exclusive mode;

  select id into v_owner from auth.users where lower(email) = lower(v_email) and email_confirmed_at is not null;
  if v_owner is null then raise exception 'owner account not found or email not confirmed'; end if;
  if exists (select 1 from demo_sessions where user_id = v_owner) then raise exception 'owner account is a demo visitor'; end if;

  -- The sandbox must still be a live sandbox with at least 30 minutes left, so cleanup cannot race the conversion.
  select user_id into v_visitor from demo_sessions where organization_id = v_org;
  if v_visitor is null then raise exception 'no demo session for this sandbox'; end if;
  perform 1 from organizations where id = v_org and is_demo and demo_expires_at > now() + interval '30 minutes' and archived_at is null for update;
  if not found then raise exception 'not an unexpired sandbox with at least 30 minutes left'; end if;

  -- Every member other than the visitor must be a seeded, passwordless synthetic staff identity.
  if exists (
    select 1 from organization_memberships m left join auth.users u on u.id = m.user_id
     where m.organization_id = v_org and m.user_id <> v_visitor
       and (u.id is null or lower(u.email) not like '%' || v_staff_domain
            or coalesce(u.encrypted_password, '') <> '' or m.role = 'OWNER')
  ) then raise exception 'sandbox has members other than the visitor and synthetic staff'; end if;
  -- No inbound channel may route to it: a LIVE or externally addressed connection would let a webhook caller reach the AI.
  if exists (select 1 from integration_connections where organization_id = v_org
              and (mode = 'LIVE' or external_account_id is not null or config ? 'inboundAddress'))
  then raise exception 'sandbox has a routable channel connection'; end if;
  if v_owner in (select user_id from organization_memberships where organization_id = v_org) then
    raise exception 'owner account is already a member of this sandbox';
  end if;

  update organizations
     set is_demo = false, demo_expires_at = null, slug = v_slug,
         name = 'Nova Aesthetic Clinic (private showcase)', legal_name = 'Nova Aesthetic Clinic (fictional)',
         settings = settings || '{"privateShowcase": true}'::jsonb
   where id = v_org;

  update organization_invitations set status = 'REVOKED', updated_at = now()
   where organization_id = v_org and status = 'PENDING';
  delete from widget_sessions where organization_id = v_org;

  delete from organization_memberships where organization_id = v_org and user_id = v_visitor;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'visitor membership not found'; end if;
  delete from demo_sessions where organization_id = v_org;
  delete from private.auth_sessions where user_id = v_visitor;

  update organization_memberships set status = 'SUSPENDED', updated_at = now() where organization_id = v_org;
  delete from private.auth_sessions s using organization_memberships m where m.organization_id = v_org and s.user_id = m.user_id;

  insert into organization_memberships (organization_id, user_id, role) values (v_org, v_owner, 'OWNER');

  -- Postconditions: the owner is the only ACTIVE member and nothing pending remains.
  if (select count(*) from organization_memberships where organization_id = v_org and status = 'ACTIVE') <> 1 then
    raise exception 'postcondition: more than one active member';
  end if;
  if exists (select 1 from organization_invitations where organization_id = v_org and status = 'PENDING') then
    raise exception 'postcondition: pending invitation left';
  end if;
end $$;
