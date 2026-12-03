-- Deployment-wide atomic AI spend ledger (features/ai-agent/spend.ts).
--
-- Every paid OpenAI request (agent response rounds, query and indexing embeddings, background jobs, live evals)
-- first RESERVES its worst-case estimated cost here, in its own committed transaction, then settles to the
-- provider-reported usage. `committed_micro_usd` = sum of open reservations + settled actuals for the UTC day and
-- is only ever changed by a conditional UPDATE that keeps it <= the configured cap, so concurrent requests on any
-- number of server instances cannot admit more than the cap between them.
--
-- Server-only: the `private` schema is not exposed through the Data API and is granted to service_role only.
-- The ledger is a single deployment-wide total; reservation rows keep the organization id for audit only and are
-- never readable by tenants.

create table private.ai_spend_days (
  day date primary key,
  committed_micro_usd bigint not null default 0 check (committed_micro_usd >= 0),
  updated_at timestamptz not null default now()
);

create table private.ai_spend_reservations (
  id uuid primary key default gen_random_uuid(),
  day date not null references private.ai_spend_days (day),
  organization_id uuid references public.organizations (id) on delete set null,
  kind text not null check (kind in ('RESPONSE','EMBEDDING')),
  model text not null,
  -- Worst-case cost reserved before the request was sent.
  reserved_micro_usd bigint not null check (reserved_micro_usd > 0),
  -- Amount currently counted in ai_spend_days.committed_micro_usd for this request.
  charged_micro_usd bigint not null check (charged_micro_usd >= 0),
  -- RESERVED: in flight · SETTLED: charged at provider-reported usage · RELEASED: provider rejected it, nothing billed
  -- UNCERTAIN: failed/timed out, kept charged at the reservation · EXPIRED: abandoned (process died), kept charged.
  status text not null check (status in ('RESERVED','SETTLED','RELEASED','UNCERTAIN','EXPIRED')),
  input_tokens integer,
  output_tokens integer,
  correlation_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  finished_at timestamptz
);

create index ai_spend_reservations_open_idx on private.ai_spend_reservations (expires_at) where status = 'RESERVED';
create index ai_spend_reservations_correlation_idx on private.ai_spend_reservations (correlation_id) where correlation_id is not null;

alter table private.ai_spend_days enable row level security;
alter table private.ai_spend_reservations enable row level security;
revoke all on private.ai_spend_days, private.ai_spend_reservations from public;
grant select, insert, update, delete on private.ai_spend_days, private.ai_spend_reservations to service_role;
