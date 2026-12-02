-- ClinicFlow AI — reference defaults and realtime publication.

alter table public.leads alter column reference
  set default ('L-' || lpad(nextval('public.lead_reference_seq')::text, 6, '0'));
alter table public.appointments alter column reference
  set default ('A-' || lpad(nextval('public.appointment_reference_seq')::text, 6, '0'));

-- Supabase Realtime: publish tenant tables used by the live inbox. Realtime
-- applies RLS to postgres_changes for the subscribing user. The publication
-- exists on hosted Supabase; locally it is created if missing.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  alter publication supabase_realtime add table public.messages, public.conversations, public.notifications, public.human_handovers;
exception when duplicate_object then null;
end $$;
