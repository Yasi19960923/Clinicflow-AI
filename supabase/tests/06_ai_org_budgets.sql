-- Per-organization AI budgets (20261207000100_ai_org_budgets.sql): integrity rules hold for every writer, the tables
-- are server-only, and allocation history is append-only even for the service role.
begin;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'budget-owner@test.example');
insert into organizations (id, name, slug) values ('10000000-0000-0000-0000-0000000000e1', 'Budget Org', 'budget-org-test');
insert into organization_memberships (organization_id, user_id, role) values
  ('10000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e1', 'OWNER');
insert into private.ai_budget_periods (id, organization_id, period_start, period_end, allocated_micro_usd)
  values ('20000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000e1', '2027-01-01', '2027-02-01', 10000000);
insert into private.ai_budget_adjustments (organization_id, period_id, kind, amount_micro_usd, reason, idempotency_key)
  values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'ALLOCATION', 10000000, 'initial allocation', 'sql-test-allocation-1');
insert into private.ai_spend_days (day) values ('2027-01-02');
insert into organizations (id, name, slug) values ('10000000-0000-0000-0000-0000000000e2', 'Other Org', 'budget-org-other');
insert into private.ai_budget_periods (id, organization_id, period_start, period_end, allocated_micro_usd)
  values ('20000000-0000-0000-0000-0000000000e2', '10000000-0000-0000-0000-0000000000e2', '2027-01-01', '2027-02-01', 1000);

do $$
begin
  begin -- periods of one organization never overlap
    insert into private.ai_budget_periods (organization_id, period_start, period_end, allocated_micro_usd)
      values ('10000000-0000-0000-0000-0000000000e1', '2027-01-15', '2027-03-01', 1);
    raise exception 'overlapping billing periods accepted';
  exception when exclusion_violation then null;
  end;
  -- back-to-back periods are allowed ([start, end))
  insert into private.ai_budget_periods (organization_id, period_start, period_end, allocated_micro_usd)
    values ('10000000-0000-0000-0000-0000000000e1', '2027-02-01', '2027-03-01', 1);
  begin
    insert into private.ai_budget_periods (organization_id, period_start, period_end) values ('10000000-0000-0000-0000-0000000000e1', '2028-02-01', '2028-01-01');
    raise exception 'period ending before it starts accepted';
  exception when check_violation then null;
  end;
  begin
    update private.ai_budget_periods set committed_micro_usd = -1 where id = '20000000-0000-0000-0000-0000000000e1';
    raise exception 'negative committed spend accepted';
  exception when check_violation then null;
  end;
  begin
    update private.ai_budget_periods set allocated_micro_usd = -1 where id = '20000000-0000-0000-0000-0000000000e1';
    raise exception 'negative allocation accepted';
  exception when check_violation then null;
  end;
  begin -- an increase must be positive, a decrease negative
    insert into private.ai_budget_adjustments (organization_id, period_id, kind, amount_micro_usd, reason, idempotency_key)
      values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'TOP_UP', -5, 'negative top-up', 'sql-test-bad-top-up');
    raise exception 'negative top-up accepted';
  exception when check_violation then null;
  end;
  begin -- one idempotency key, one change
    insert into private.ai_budget_adjustments (organization_id, period_id, kind, amount_micro_usd, reason, idempotency_key)
      values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'INCREASE', 5, 'duplicate key', 'sql-test-allocation-1');
    raise exception 'duplicate idempotency key accepted';
  exception when unique_violation then null;
  end;
  begin -- an adjustment cannot point at another organization's period
    insert into private.ai_budget_adjustments (organization_id, period_id, kind, amount_micro_usd, reason, idempotency_key)
      values ('10000000-0000-0000-0000-0000000000e2', '20000000-0000-0000-0000-0000000000e1', 'INCREASE', 5, 'cross-tenant', 'sql-test-cross-tenant');
    raise exception 'cross-organization adjustment accepted';
  exception when foreign_key_violation then null;
  end;
  begin -- a new reservation for an organization must name its billing period
    insert into private.ai_spend_reservations (day, organization_id, kind, model, reserved_micro_usd, charged_micro_usd, status, expires_at)
      values ('2027-01-02', '10000000-0000-0000-0000-0000000000e1', 'RESPONSE', 'gpt-5.4-mini', 100, 100, 'RESERVED', now());
    raise exception 'organization reservation without a billing period accepted';
  exception when check_violation then null;
  end;
  begin -- a reservation can only name a period of its OWN organization (composite tenant FK)
    insert into private.ai_spend_reservations (day, organization_id, budget_period_id, kind, model, reserved_micro_usd, charged_micro_usd, status, expires_at)
      values ('2027-01-02', '10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e2', 'RESPONSE', 'gpt-5.4-mini', 100, 100, 'RESERVED', now());
    raise exception 'reservation charged to another organization''s period accepted';
  exception when foreign_key_violation then null;
  end;
  begin -- an audit entry can only name a period of its OWN organization (composite tenant FK)
    insert into private.ai_budget_audit (organization_id, period_id, action, reason)
      values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e2', 'PERIOD_STATUS_CHANGED', 'cross-tenant audit');
    raise exception 'audit entry naming another organization''s period accepted';
  exception when foreign_key_violation then null;
  end;
  begin -- nor a period without its organization
    insert into private.ai_budget_audit (period_id, action, reason)
      values ('20000000-0000-0000-0000-0000000000e1', 'PERIOD_STATUS_CHANGED', 'period without org');
    raise exception 'audit entry with a period but no organization accepted';
  exception when check_violation then null;
  end;
  -- platform-wide entries (no organization, no period) and same-clinic period entries are accepted
  insert into private.ai_budget_audit (action, reason) values ('PLATFORM_PAUSED', 'sql test platform pause');
  insert into private.ai_budget_audit (organization_id, period_id, action, reason)
    values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 'PERIOD_STATUS_CHANGED', 'same clinic');
  begin -- a period is never named without its organization
    insert into private.ai_spend_reservations (day, budget_period_id, kind, model, reserved_micro_usd, charged_micro_usd, status, expires_at)
      values ('2027-01-02', '20000000-0000-0000-0000-0000000000e1', 'RESPONSE', 'gpt-5.4-mini', 100, 100, 'RESERVED', now());
    raise exception 'reservation with a period but no organization accepted';
  exception when check_violation then null;
  end;
  -- a reservation that predates per-organization budgets (pre_budget) can still expire and settle
  insert into private.ai_spend_reservations (id, day, organization_id, kind, model, reserved_micro_usd, charged_micro_usd, status, expires_at, pre_budget)
    values ('30000000-0000-0000-0000-0000000000e1', '2027-01-02', '10000000-0000-0000-0000-0000000000e1', 'RESPONSE', 'gpt-5.4-mini', 100, 100, 'RESERVED', now() - interval '1 hour', true);
  update private.ai_spend_reservations set status = 'EXPIRED', finished_at = now() where id = '30000000-0000-0000-0000-0000000000e1';
  update private.ai_spend_reservations set status = 'SETTLED', charged_micro_usd = 50 where id = '30000000-0000-0000-0000-0000000000e1';
  begin -- financial history keeps the organization from being deleted
    delete from organizations where id = '10000000-0000-0000-0000-0000000000e1';
    raise exception 'organization with billing history deleted';
  exception when foreign_key_violation then null;
  end;
end $$;

-- Clinic users (even the owner) and anonymous requests cannot see or change any of it.
select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
do $$
begin
  begin
    perform 1 from private.ai_budget_periods;
    raise exception 'authenticated can read private.ai_budget_periods';
  exception when insufficient_privilege then null;
  end;
  begin
    update private.ai_platform_controls set live_ai_paused = false;
    raise exception 'authenticated can change the platform kill switch';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
begin
  begin
    perform 1 from private.ai_budget_adjustments;
    raise exception 'anon can read private.ai_budget_adjustments';
  exception when insufficient_privilege then null;
  end;
end $$;

-- service_role (server only) reads and writes budgets, but cannot rewrite or delete history.
select set_config('role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$
declare n int;
begin
  select count(*) into n from private.ai_budget_adjustments where organization_id = '10000000-0000-0000-0000-0000000000e1';
  if n <> 1 then raise exception 'service_role sees % adjustments (expected 1)', n; end if;
  update private.ai_budget_periods set status = 'PAUSED' where id = '20000000-0000-0000-0000-0000000000e1';
  begin
    update private.ai_budget_adjustments set amount_micro_usd = 1;
    raise exception 'service_role can rewrite an adjustment';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from private.ai_budget_audit;
    raise exception 'service_role can delete audit entries';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from private.ai_budget_periods where id = '20000000-0000-0000-0000-0000000000e1';
    raise exception 'service_role can delete a billing period';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
