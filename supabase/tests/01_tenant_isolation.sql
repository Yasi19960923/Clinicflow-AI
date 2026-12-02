-- Cross-tenant isolation: reads, writes, links, searches and role restrictions.
begin;

-- Fixtures (as superuser/service): two orgs, users with various roles.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a-owner@test.example'),
  ('00000000-0000-0000-0000-00000000000b', 'b-owner@test.example'),
  ('00000000-0000-0000-0000-0000000000a2', 'a-viewer@test.example'),
  ('00000000-0000-0000-0000-0000000000a3', 'a-marketer@test.example'),
  ('00000000-0000-0000-0000-0000000000ff', 'nobody@test.example');
insert into organizations (id, name, slug) values
  ('10000000-0000-0000-0000-00000000000a', 'Org A', 'org-a-test'),
  ('10000000-0000-0000-0000-00000000000b', 'Org B', 'org-b-test');
insert into organization_memberships (organization_id, user_id, role) values
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'OWNER'),
  ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'OWNER'),
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a2', 'VIEWER'),
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a3', 'MARKETER');
insert into contacts (id, organization_id, full_name, phone_e164) values
  ('20000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', 'Alice A', '+971500000001'),
  ('20000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', 'Bob B', '+971500000002');
insert into leads (id, organization_id, contact_id, source) values
  ('30000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'WEBSITE'),
  ('30000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'WEBSITE');
insert into conversations (id, organization_id, contact_id, channel) values
  ('40000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000a', 'WEBSITE'),
  ('40000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'WEBSITE');
insert into messages (organization_id, conversation_id, direction, sender_type, body) values
  ('10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000a', 'INBOUND', 'CUSTOMER', 'hello from A'),
  ('10000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-00000000000b', 'INBOUND', 'CUSTOMER', 'hello from B');
insert into integration_connections (organization_id, provider, encrypted_secrets) values
  ('10000000-0000-0000-0000-00000000000a', 'WHATSAPP', 'v1.secret');

-- ---------------------------------------------------------------- Org A owner
select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);

do $$
declare n int;
begin
  select count(*) into n from contacts;
  if n <> 1 then raise exception 'owner A sees % contacts (expected 1)', n; end if;
  select count(*) into n from leads where organization_id = '10000000-0000-0000-0000-00000000000b';
  if n <> 0 then raise exception 'owner A can read org B leads'; end if;
  select count(*) into n from messages where body ilike '%from B%';
  if n <> 0 then raise exception 'owner A can search org B messages'; end if;
  select count(*) into n from organizations;
  if n <> 1 then raise exception 'owner A sees % organizations', n; end if;

  -- Update across tenants affects zero rows.
  update leads set stage = 'LOST' where id = '30000000-0000-0000-0000-00000000000b';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'owner A updated an org B lead'; end if;

  -- Insert into org B is rejected by RLS.
  begin
    insert into contacts (organization_id, full_name) values ('10000000-0000-0000-0000-00000000000b', 'Mallory');
    raise exception 'insert into org B was allowed';
  exception when insufficient_privilege then null;
  end;

  -- Linking an org A lead to an org B contact is rejected by the composite tenant FK.
  begin
    insert into leads (organization_id, contact_id, source) values ('10000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000b', 'MANUAL');
    raise exception 'cross-tenant link was allowed';
  exception when foreign_key_violation then null;
  end;

  -- Forged organization_id on an otherwise valid row: rejected.
  begin
    insert into leads (organization_id, contact_id, source) values ('10000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-00000000000b', 'MANUAL');
    raise exception 'forged organization_id was allowed';
  exception when insufficient_privilege then null;
  end;

  -- Encrypted integration secrets are never selectable by API roles.
  begin
    perform encrypted_secrets from integration_connections;
    raise exception 'encrypted_secrets column readable';
  exception when insufficient_privilege then null;
  end;

  -- Owner cannot escalate themselves into org B.
  begin
    insert into organization_memberships (organization_id, user_id, role) values ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000a', 'OWNER');
    raise exception 'self-join to org B allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---------------------------------------------------------------- Org A viewer (read-only)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from leads;
  if n <> 1 then raise exception 'viewer should read 1 lead, got %', n; end if;
  begin
    insert into contacts (organization_id, full_name) values ('10000000-0000-0000-0000-00000000000a', 'Viewer insert');
    raise exception 'viewer insert allowed';
  exception when insufficient_privilege then null;
  end;
  update leads set stage = 'LOST';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'viewer updated leads'; end if;
  -- Viewer cannot promote themselves.
  update organization_memberships set role = 'OWNER' where user_id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'viewer escalated role'; end if;
end $$;

-- ---------------------------------------------------------------- Org A marketer: no message content
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from messages;
  if n <> 0 then raise exception 'marketer can read message content'; end if;
  select count(*) into n from leads;
  if n <> 1 then raise exception 'marketer should read leads'; end if;
end $$;

-- ---------------------------------------------------------------- Non-member
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ff","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from contacts;
  if n <> 0 then raise exception 'non-member sees contacts'; end if;
  select count(*) into n from organizations;
  if n <> 0 then raise exception 'non-member sees organizations'; end if;
end $$;

-- ---------------------------------------------------------------- Anonymous
select set_config('role', 'anon', true), set_config('request.jwt.claims', '{}', true);
do $$
begin
  begin
    perform 1 from contacts;
    raise exception 'anon can read contacts';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
