-- Automation executor policy (backstop for features/automations/executor-policy.ts).
--
-- Only workflows whose n8n counterpart claims jobs (/api/internal/jobs/claim) may use the N8N executor. The workflows
-- below are built-in only: their n8n workflows are a scheduler trigger (wf04, wf06, wf09, wf10; system_retention is
-- internal) or inbound webhook orchestration (wf01), and never claim jobs, so N8N jobs for them would stay PENDING.
--
-- The API rejects these changes with a validation error before writing. This trigger also covers every other write
-- path (for example an OWNER/ADMIN updating automation_workflows through the Supabase Data API under RLS).
-- It rejects only a transition INTO an unsupported N8N assignment, so a row that is already misconfigured can still be
-- updated (enable/disable) and switched back to BUILT_IN. No existing data is modified by this migration.

create or replace function app.enforce_workflow_executor() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.executor = 'N8N'
     and new.key = any (array['wf01_incoming_whatsapp', 'wf04_appointment_reminder', 'wf06_lead_follow_up',
                              'wf09_daily_operations_summary', 'wf10_integration_failure_recovery', 'system_retention'])
     and (tg_op = 'INSERT' or old.executor is distinct from 'N8N' or old.key is distinct from new.key) then
    raise exception using
      errcode = 'check_violation',
      message = format('Workflow %s supports only the BUILT_IN executor (its n8n workflow does not claim jobs).', new.key);
  end if;
  return new;
end;
$$;

revoke execute on function app.enforce_workflow_executor() from public;

create trigger automation_workflows_executor_policy
  before insert or update of executor, key on public.automation_workflows
  for each row execute function app.enforce_workflow_executor();
