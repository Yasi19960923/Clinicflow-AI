-- AI spend ledger (private schema): server-only, never readable or writable by tenant or anonymous roles,
-- and committed spend can never go negative.
begin;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'ledger-owner@test.example');
insert into organizations (id, name, slug) values ('10000000-0000-0000-0000-0000000000d1', 'Ledger Org', 'ledger-org-test');
insert into organization_memberships (organization_id, user_id, role) values
  ('10000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1', 'OWNER');
insert into private.ai_spend_days (day, committed_micro_usd) values ('2026-01-01', 100);
-- A reservation made for an organization names the billing period that admitted it (20261207000100_ai_org_budgets.sql).
insert into private.ai_budget_periods (id, organization_id, period_start, period_end, allocated_micro_usd, committed_micro_usd)
  values ('20000000-0000-0000-0000-0000000000d1', '10000000-0000-0000-0000-0000000000d1', '2026-01-01', '2026-02-01', 1000, 100);
insert into private.ai_spend_reservations (day, organization_id, budget_period_id, kind, model, reserved_micro_usd, charged_micro_usd, status, expires_at)
  values ('2026-01-01', '10000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-0000000000d1', 'RESPONSE', 'gpt-5-mini', 100, 100, 'RESERVED', now());

do $$
begin
  begin
    update private.ai_spend_days set committed_micro_usd = -1 where day = '2026-01-01';
    raise exception 'negative committed spend accepted';
  exception when check_violation then null;
  end;
  begin
    insert into private.ai_spend_reservations (day, kind, model, reserved_micro_usd, charged_micro_usd, status, expires_at)
      values ('2026-01-01', 'RESPONSE', 'gpt-5-mini', 100, 100, 'BOGUS', now());
    raise exception 'unknown reservation status accepted';
  exception when check_violation then null;
  end;
end $$;

-- Even the owner of the organization that made the reservation cannot see or change the ledger.
select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
do $$
begin
  begin
    perform 1 from private.ai_spend_reservations;
    raise exception 'authenticated can read private.ai_spend_reservations';
  exception when insufficient_privilege then null;
  end;
  begin
    update private.ai_spend_days set committed_micro_usd = 0;
    raise exception 'authenticated can reset private.ai_spend_days';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
begin
  begin
    perform 1 from private.ai_spend_days;
    raise exception 'anon can read private.ai_spend_days';
  exception when insufficient_privilege then null;
  end;
end $$;

-- service_role (server only) can.
select set_config('role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$
declare n int;
begin
  select count(*) into n from private.ai_spend_reservations where organization_id = '10000000-0000-0000-0000-0000000000d1';
  if n <> 1 then raise exception 'service_role sees % reservations (expected 1)', n; end if;
end $$;

rollback;
