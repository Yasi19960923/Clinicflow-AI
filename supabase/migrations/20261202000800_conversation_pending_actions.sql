-- Server-held pending actions for AI-assisted booking. The model can only
-- PROPOSE a booking; the server stores it here and executes it only after an
-- explicit, deterministically-detected customer confirmation.
alter table public.conversations
  add column pending_action jsonb,
  add column pending_action_expires_at timestamptz,
  add column ai_unknown_streak smallint not null default 0;
