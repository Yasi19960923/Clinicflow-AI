-- Automation executor policy: built-in-only workflows can never be ASSIGNED the N8N executor, by any write path
-- (service context or an OWNER through the Data API under RLS). Already-misconfigured rows stay editable and can be
-- switched back to BUILT_IN.
begin;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c1', 'c-owner@test.example');
insert into organizations (id, name, slug) values ('10000000-0000-0000-0000-0000000000c1', 'Executor Policy Org', 'executor-policy-org-test');
insert into organization_memberships (organization_id, user_id, role)
  values ('10000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'OWNER');
insert into automation_workflows (id, organization_id, key, name, description, trigger_description) values
  ('50000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000c1', 'wf01_incoming_whatsapp', 'WF01', 'x', 'x'),
  ('50000000-0000-0000-0000-0000000000c4', '10000000-0000-0000-0000-0000000000c1', 'wf04_appointment_reminder', 'WF04', 'x', 'x'),
  ('50000000-0000-0000-0000-0000000000c6', '10000000-0000-0000-0000-0000000000c1', 'wf06_lead_follow_up', 'WF06', 'x', 'x'),
  ('50000000-0000-0000-0000-0000000000c9', '10000000-0000-0000-0000-0000000000c1', 'wf09_daily_operations_summary', 'WF09', 'x', 'x'),
  ('50000000-0000-0000-0000-0000000000ca', '10000000-0000-0000-0000-0000000000c1', 'wf10_integration_failure_recovery', 'WF10', 'x', 'x'),
  ('50000000-0000-0000-0000-0000000000c3', '10000000-0000-0000-0000-0000000000c1', 'wf03_booking_confirmation', 'WF03', 'x', 'x');

-- Service context (superuser here): every built-in-only workflow rejects N8N on update and on insert.
do $$
declare k text;
begin
  foreach k in array array['wf01_incoming_whatsapp','wf04_appointment_reminder','wf06_lead_follow_up','wf09_daily_operations_summary','wf10_integration_failure_recovery'] loop
    begin
      update automation_workflows set executor = 'N8N' where organization_id = '10000000-0000-0000-0000-0000000000c1' and key = k;
      raise exception 'N8N accepted for % (update)', k;
    exception when check_violation then null;
    end;
  end loop;
  begin
    insert into automation_workflows (organization_id, key, name, description, trigger_description, executor)
      values ('10000000-0000-0000-0000-0000000000c1', 'wf01_incoming_whatsapp', 'dup', 'x', 'x', 'N8N');
    raise exception 'N8N accepted for wf01 (insert)';
  exception when check_violation then null;
  end;
  -- A job-claiming workflow accepts N8N.
  update automation_workflows set executor = 'N8N' where id = '50000000-0000-0000-0000-0000000000c3';
  update automation_workflows set executor = 'BUILT_IN' where id = '50000000-0000-0000-0000-0000000000c3';
end $$;

-- OWNER through the Data API (role authenticated, RLS enforced): the same rule applies.
select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
do $$
declare n int;
begin
  begin
    update automation_workflows set executor = 'N8N' where id = '50000000-0000-0000-0000-0000000000c4';
    raise exception 'owner assigned N8N to wf04 through RLS';
  exception when check_violation then null;
  end;
  begin
    update automation_workflows set executor = 'N8N' where id = '50000000-0000-0000-0000-0000000000c1';
    raise exception 'owner assigned N8N to wf01 through RLS';
  exception when check_violation then null;
  end;
  update automation_workflows set executor = 'N8N' where id = '50000000-0000-0000-0000-0000000000c3';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'owner could not assign N8N to a job-claiming workflow'; end if;
end $$;
reset role;

-- A row misconfigured before this policy existed (simulated by bypassing the trigger) stays editable and can be
-- switched back to BUILT_IN, but cannot be re-assigned N8N once fixed.
set local session_replication_role = replica;
update automation_workflows set executor = 'N8N' where id = '50000000-0000-0000-0000-0000000000c6';
set local session_replication_role = origin;
do $$
begin
  update automation_workflows set is_enabled = false where id = '50000000-0000-0000-0000-0000000000c6';
  update automation_workflows set executor = coalesce(null, executor), is_enabled = true where id = '50000000-0000-0000-0000-0000000000c6';
  update automation_workflows set executor = 'BUILT_IN' where id = '50000000-0000-0000-0000-0000000000c6';
  begin
    update automation_workflows set executor = 'N8N' where id = '50000000-0000-0000-0000-0000000000c6';
    raise exception 'N8N re-accepted for wf06 after remediation';
  exception when check_violation then null;
  end;
end $$;

rollback;
