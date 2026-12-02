-- ClinicFlow AI — Row Level Security. Deny by default; access requires an
-- ACTIVE membership in the row's organization and an allowed role.
--
-- Helper functions are SECURITY DEFINER so policies on organization_memberships
-- do not recurse. They have a fixed empty search_path, fully-qualified names,
-- no dynamic SQL and only read the caller's own memberships via auth.uid().

create or replace function app.is_member(org uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organization_memberships m
    where m.organization_id = org and m.user_id = auth.uid() and m.status = 'ACTIVE'
  )
$$;

create or replace function app.has_role(org uuid, roles text[]) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organization_memberships m
    where m.organization_id = org and m.user_id = auth.uid() and m.status = 'ACTIVE' and m.role = any (roles)
  )
$$;

create or replace function app.member_role(org uuid) returns text
language sql stable security definer
set search_path = ''
as $$
  select m.role from public.organization_memberships m
  where m.organization_id = org and m.user_id = auth.uid() and m.status = 'ACTIVE'
$$;

create or replace function app.shares_org_with(other_user uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships a
    join public.organization_memberships b on a.organization_id = b.organization_id
    where a.user_id = auth.uid() and a.status = 'ACTIVE' and b.user_id = other_user
  )
$$;

revoke execute on function app.is_member(uuid), app.has_role(uuid, text[]), app.member_role(uuid), app.shares_org_with(uuid) from public;
grant execute on function app.is_member(uuid), app.has_role(uuid, text[]), app.member_role(uuid), app.shares_org_with(uuid) to authenticated, service_role;

-- Applies the standard tenant policy pair. Executed only at migration time.
create or replace function app.apply_tenant_policies(
  tbl regclass, select_roles text[], write_roles text[], allow_update boolean default true, allow_delete boolean default false
) returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format('alter table %s enable row level security', tbl);
  execute format('alter table %s force row level security', tbl);
  execute format(
    'create policy tenant_select on %s for select to authenticated using (app.has_role(organization_id, %L::text[]))',
    tbl, select_roles);
  if write_roles is not null then
    execute format(
      'create policy tenant_insert on %s for insert to authenticated with check (app.has_role(organization_id, %L::text[]))',
      tbl, write_roles);
    if allow_update then
      execute format(
        'create policy tenant_update on %s for update to authenticated using (app.has_role(organization_id, %L::text[])) with check (app.has_role(organization_id, %L::text[]))',
        tbl, write_roles, write_roles);
    end if;
    if allow_delete then
      execute format(
        'create policy tenant_delete on %s for delete to authenticated using (app.has_role(organization_id, %L::text[]))',
        tbl, write_roles);
    end if;
  end if;
end;
$$;
revoke execute on function app.apply_tenant_policies(regclass, text[], text[], boolean, boolean) from public;

do $$
declare
  all_roles text[] := array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','CLINICIAN','MARKETER','VIEWER'];
  ops text[] := array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT'];
  inbox_read text[] := array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','CLINICIAN','VIEWER'];
  inbox_write text[] := array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','CLINICIAN'];
  mgmt text[] := array['OWNER','ADMIN','MANAGER'];
  admins text[] := array['OWNER','ADMIN'];
  crm_read text[] := array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','CLINICIAN','MARKETER','VIEWER'];
begin
  -- Catalog / configuration (readable by all members, managed by management)
  perform app.apply_tenant_policies('public.branches', all_roles, mgmt);
  perform app.apply_tenant_policies('public.branch_operating_hours', all_roles, mgmt, true, true);
  perform app.apply_tenant_policies('public.branch_holidays', all_roles, mgmt, true, true);
  perform app.apply_tenant_policies('public.clinic_staff', all_roles, mgmt);
  perform app.apply_tenant_policies('public.providers', all_roles, mgmt);
  perform app.apply_tenant_policies('public.provider_availability', all_roles, mgmt, true, true);
  perform app.apply_tenant_policies('public.provider_time_off', all_roles, array['OWNER','ADMIN','MANAGER','RECEPTIONIST'], true, true);
  perform app.apply_tenant_policies('public.services', all_roles, mgmt);
  perform app.apply_tenant_policies('public.service_branches', all_roles, mgmt, false, true);
  perform app.apply_tenant_policies('public.provider_services', all_roles, mgmt, false, true);
  perform app.apply_tenant_policies('public.tags', all_roles, array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','MARKETER'], true, true);
  perform app.apply_tenant_policies('public.communication_templates', all_roles, mgmt);

  -- CRM
  perform app.apply_tenant_policies('public.contacts', crm_read, ops);
  perform app.apply_tenant_policies('public.contact_preferences', crm_read, ops);
  perform app.apply_tenant_policies('public.consent_events', crm_read, ops, false, false); -- append-only
  perform app.apply_tenant_policies('public.leads', crm_read, ops);
  perform app.apply_tenant_policies('public.lead_stage_history', crm_read, ops, false, false);
  perform app.apply_tenant_policies('public.lead_score_events', crm_read, ops, false, false);
  perform app.apply_tenant_policies('public.lead_notes', inbox_read, ops, false, false);
  perform app.apply_tenant_policies('public.lead_tags', crm_read, array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','MARKETER'], false, true);
  perform app.apply_tenant_policies('public.follow_up_tasks', inbox_read, ops);

  -- Conversations (marketers do not read message content)
  perform app.apply_tenant_policies('public.conversations', inbox_read, inbox_write);
  perform app.apply_tenant_policies('public.messages', inbox_read, inbox_write, false, false);
  perform app.apply_tenant_policies('public.message_delivery_events', inbox_read, null);
  perform app.apply_tenant_policies('public.conversation_assignments', inbox_read, inbox_write, false, false);
  perform app.apply_tenant_policies('public.human_handovers', inbox_read, inbox_write);

  -- Appointments
  perform app.apply_tenant_policies('public.appointments', crm_read, array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT']);
  perform app.apply_tenant_policies('public.appointment_status_history', crm_read, ops, false, false);
  perform app.apply_tenant_policies('public.booking_confirmations', inbox_read, ops);

  -- Knowledge base
  perform app.apply_tenant_policies('public.knowledge_documents', all_roles, array['OWNER','ADMIN','MANAGER','MARKETER']);
  perform app.apply_tenant_policies('public.knowledge_document_versions', all_roles, array['OWNER','ADMIN','MANAGER','MARKETER'], false, false);
  perform app.apply_tenant_policies('public.knowledge_chunks', all_roles, null);

  -- AI
  perform app.apply_tenant_policies('public.ai_configurations', all_roles, admins);
  perform app.apply_tenant_policies('public.ai_prompt_versions', mgmt, admins, false, false);
  perform app.apply_tenant_policies('public.ai_interactions', mgmt, null);
  perform app.apply_tenant_policies('public.ai_usage_events', mgmt, null);
  perform app.apply_tenant_policies('public.ai_evaluation_results', mgmt, null);

  -- Integrations & automation (writes go through authorized server code with service context)
  perform app.apply_tenant_policies('public.integration_connections', mgmt, admins);
  perform app.apply_tenant_policies('public.external_record_mappings', mgmt, null);
  perform app.apply_tenant_policies('public.automation_workflows', array['OWNER','ADMIN','MANAGER','RECEPTIONIST','AGENT','VIEWER'], admins);
  perform app.apply_tenant_policies('public.automation_executions', array['OWNER','ADMIN','MANAGER','VIEWER'], null);
  perform app.apply_tenant_policies('public.jobs', array['OWNER','ADMIN','MANAGER'], null);
  perform app.apply_tenant_policies('public.outbox_events', array['OWNER','ADMIN','MANAGER'], null);
  perform app.apply_tenant_policies('public.webhook_events', admins, null);
  perform app.apply_tenant_policies('public.retention_policies', mgmt, admins);
  perform app.apply_tenant_policies('public.mock_email_outbox', admins, null);
end $$;

-- Organizations
alter table public.organizations enable row level security;
alter table public.organizations force row level security;
create policy org_select on public.organizations for select to authenticated using (app.is_member(id));
create policy org_update on public.organizations for update to authenticated
  using (app.has_role(id, array['OWNER','ADMIN'])) with check (app.has_role(id, array['OWNER','ADMIN']));

-- Memberships: members see co-members; admins manage. Only owners may grant OWNER.
alter table public.organization_memberships enable row level security;
alter table public.organization_memberships force row level security;
create policy membership_select on public.organization_memberships for select to authenticated
  using (user_id = auth.uid() or app.is_member(organization_id));
create policy membership_insert on public.organization_memberships for insert to authenticated
  with check (app.has_role(organization_id, array['OWNER','ADMIN']) and (role <> 'OWNER' or app.has_role(organization_id, array['OWNER'])));
create policy membership_update on public.organization_memberships for update to authenticated
  using (app.has_role(organization_id, array['OWNER','ADMIN']) and user_id <> auth.uid())
  with check (app.has_role(organization_id, array['OWNER','ADMIN']) and (role <> 'OWNER' or app.has_role(organization_id, array['OWNER'])));
create policy membership_delete on public.organization_memberships for delete to authenticated
  using (app.has_role(organization_id, array['OWNER','ADMIN']) and user_id <> auth.uid() and role <> 'OWNER');

alter table public.organization_invitations enable row level security;
alter table public.organization_invitations force row level security;
create policy invitation_select on public.organization_invitations for select to authenticated
  using (app.has_role(organization_id, array['OWNER','ADMIN','MANAGER']));
create policy invitation_write on public.organization_invitations for all to authenticated
  using (app.has_role(organization_id, array['OWNER','ADMIN']))
  with check (app.has_role(organization_id, array['OWNER','ADMIN']));

-- Profiles: own profile, or profiles of co-members.
alter table public.profiles enable row level security;
alter table public.profiles force row level security;
create policy profile_select on public.profiles for select to authenticated using (id = auth.uid() or app.shares_org_with(id));
create policy profile_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Notifications: user-targeted or role-targeted within the user's organization.
alter table public.notifications enable row level security;
alter table public.notifications force row level security;
create policy notification_select on public.notifications for select to authenticated
  using (app.is_member(organization_id) and (
    recipient_user_id = auth.uid()
    or (recipient_user_id is null and (cardinality(recipient_roles) = 0 or app.member_role(organization_id) = any (recipient_roles)))
  ));

alter table public.notification_reads enable row level security;
alter table public.notification_reads force row level security;
create policy notification_reads_own on public.notification_reads for all to authenticated
  using (user_id = auth.uid() and app.is_member(organization_id))
  with check (user_id = auth.uid() and app.is_member(organization_id));

-- Audit logs: management can read; members can append entries attributed to themselves.
alter table public.audit_logs enable row level security;
alter table public.audit_logs force row level security;
create policy audit_select on public.audit_logs for select to authenticated
  using (app.has_role(organization_id, array['OWNER','ADMIN','MANAGER']));
create policy audit_insert on public.audit_logs for insert to authenticated
  with check (app.is_member(organization_id) and actor_user_id = auth.uid());

-- Demo sessions: a user can see only their own sandbox record.
alter table public.demo_sessions enable row level security;
alter table public.demo_sessions force row level security;
create policy demo_session_select on public.demo_sessions for select to authenticated using (user_id = auth.uid());

-- Widget sessions: server-only (service role). RLS enabled with no policies = deny.
alter table public.widget_sessions enable row level security;
alter table public.widget_sessions force row level security;

-- Grants. RLS decides row visibility; anon gets nothing.
revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant usage on schema public to authenticated, service_role;
grant usage on schema private to service_role;
grant all on all tables in schema private to service_role;

-- Column-level protection: encrypted integration secrets are never readable by API roles.
revoke select on public.integration_connections from authenticated;
grant select (id, organization_id, provider, status, mode, config, secret_hint, external_account_id,
  last_checked_at, last_error_code, verified_at, created_at, updated_at)
  on public.integration_connections to authenticated;
revoke update on public.integration_connections from authenticated;
grant update (status, mode, config, last_checked_at, last_error_code, verified_at) on public.integration_connections to authenticated;

-- Audit logs: no update/delete for API roles.
revoke update, delete on public.audit_logs from authenticated;
