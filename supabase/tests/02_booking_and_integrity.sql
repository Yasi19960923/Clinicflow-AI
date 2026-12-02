-- Double-booking protection, audit immutability and idempotency constraints.
begin;
insert into organizations (id, name, slug) values ('10000000-0000-0000-0000-0000000000c1', 'Org C', 'org-c-test');
insert into branches (id, organization_id, name) values ('50000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000c1', 'Main');
insert into providers (id, organization_id, display_name, title, primary_branch_id) values ('60000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000c1', 'P1', 'Consultant', '50000000-0000-0000-0000-0000000000c1');
insert into services (id, organization_id, name, slug, category, duration_minutes) values ('70000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000c1', 'Consult', 'consult', 'GENERAL', 30);
insert into contacts (id, organization_id, full_name) values ('20000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000c1', 'Carol');

insert into appointments (organization_id, contact_id, branch_id, service_id, provider_id, starts_at, ends_at, blocked_until, status)
values ('10000000-0000-0000-0000-0000000000c1', '20000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-0000000000c1', '70000000-0000-0000-0000-0000000000c1', '60000000-0000-0000-0000-0000000000c1',
  '2030-01-01 10:00+04', '2030-01-01 10:30+04', '2030-01-01 10:40+04', 'CONFIRMED');

do $$
begin
  -- Overlapping (inside buffer) active booking for the same provider must fail.
  begin
    insert into appointments (organization_id, contact_id, branch_id, service_id, provider_id, starts_at, ends_at, blocked_until, status)
    values ('10000000-0000-0000-0000-0000000000c1', '20000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-0000000000c1', '70000000-0000-0000-0000-0000000000c1', '60000000-0000-0000-0000-0000000000c1',
      '2030-01-01 10:35+04', '2030-01-01 11:05+04', '2030-01-01 11:15+04', 'REQUESTED');
    raise exception 'overlapping booking allowed';
  exception when exclusion_violation then null;
  end;
  -- Back-to-back after the buffer is allowed.
  insert into appointments (organization_id, contact_id, branch_id, service_id, provider_id, starts_at, ends_at, blocked_until, status)
  values ('10000000-0000-0000-0000-0000000000c1', '20000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-0000000000c1', '70000000-0000-0000-0000-0000000000c1', '60000000-0000-0000-0000-0000000000c1',
    '2030-01-01 10:40+04', '2030-01-01 11:10+04', '2030-01-01 11:20+04', 'CONFIRMED');
  -- A cancelled appointment does not block the slot.
  insert into appointments (organization_id, contact_id, branch_id, service_id, provider_id, starts_at, ends_at, blocked_until, status)
  values ('10000000-0000-0000-0000-0000000000c1', '20000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-0000000000c1', '70000000-0000-0000-0000-0000000000c1', '60000000-0000-0000-0000-0000000000c1',
    '2030-01-01 10:00+04', '2030-01-01 10:30+04', '2030-01-01 10:40+04', 'CANCELLED');
end $$;

-- Audit logs are append-only.
insert into audit_logs (organization_id, action, entity_type) values ('10000000-0000-0000-0000-0000000000c1', 'test.action', 'test');
do $$
begin
  begin
    update audit_logs set action = 'tampered' where action = 'test.action';
    raise exception 'audit log update allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Webhook deduplication and job dedup constraints.
insert into webhook_events (provider, event_kind, dedup_key, signature_valid, payload) values ('WHATSAPP', 'message', 'wamid.X1', true, '{}');
do $$
begin
  begin
    insert into webhook_events (provider, event_kind, dedup_key, signature_valid, payload) values ('WHATSAPP', 'message', 'wamid.X1', true, '{}');
    raise exception 'duplicate webhook accepted';
  exception when unique_violation then null;
  end;
end $$;
insert into jobs (organization_id, job_type, dedup_key) values ('10000000-0000-0000-0000-0000000000c1', 'appointment_reminder', 'reminder:x:24h');
do $$
begin
  begin
    insert into jobs (organization_id, job_type, dedup_key) values ('10000000-0000-0000-0000-0000000000c1', 'appointment_reminder', 'reminder:x:24h');
    raise exception 'duplicate reminder job accepted';
  exception when unique_violation then null;
  end;
end $$;

-- One active handover per conversation.
insert into conversations (id, organization_id, contact_id, channel) values ('40000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-0000000000c1', '20000000-0000-0000-0000-0000000000c1', 'WHATSAPP');
insert into human_handovers (organization_id, conversation_id, reason) values ('10000000-0000-0000-0000-0000000000c1', '40000000-0000-0000-0000-0000000000c1', 'COMPLAINT');
do $$
begin
  begin
    insert into human_handovers (organization_id, conversation_id, reason) values ('10000000-0000-0000-0000-0000000000c1', '40000000-0000-0000-0000-0000000000c1', 'COMPLAINT');
    raise exception 'second active handover accepted';
  exception when unique_violation then null;
  end;
end $$;

rollback;
