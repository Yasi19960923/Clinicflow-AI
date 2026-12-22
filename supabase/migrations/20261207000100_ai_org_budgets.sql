-- Per-organization AI budgets on top of the deployment-wide spend ledger (features/ai-agent/spend.ts,
-- features/ai-budget/*). Additive only: new private tables, two nullable columns and indexes on
-- private.ai_spend_reservations. No existing row or policy changes.
--
-- Model
--  * private.ai_budget_periods: one row per organization and billing period, with explicit [period_start, period_end)
--    timestamps. `allocated_micro_usd` is the period's allowance (the running sum of its adjustments);
--    `committed_micro_usd` is what is counted against it: open reservations at their worst case + settled actuals +
--    uncertain/expired reservations. A live request is admitted only by a conditional UPDATE that keeps
--    committed <= allocated, in the SAME transaction as the deployment-wide day row (private.ai_spend_days), so
--    concurrent requests on any number of instances cannot overspend either budget, and a refusal by either one
--    leaves both unchanged.
--  * private.ai_budget_adjustments: append-only record of every allocation change (initial allocation, manual
--    increase or decrease, approved top-up, correction). Allocations are kept apart from consumption. Each change
--    carries an idempotency key, so a retried or duplicated request is applied at most once.
--  * private.ai_budget_audit: append-only log of administrative changes that are not amounts (period status,
--    platform kill switch).
--  * private.ai_platform_controls: a single row holding the platform-wide emergency switch for live AI. It applies
--    without a redeploy, in addition to OPENAI_DAILY_SPEND_CAP_USD.
--  * private.ai_spend_reservations.budget_period_id: the period a reservation was admitted against (composite FK with
--    the reservation's organization). Settlement uses it (never "the current period"), so a request that finishes
--    after a period boundary is charged to the period that admitted it. Reservations that already exist are marked
--    `pre_budget` so they can still expire and settle (against the day total only).
--
-- Amounts are integer micro-USD (bigint); no floating point is stored or used for balances.
-- Server-only: the private schema is not exposed through the Data API and is granted to service_role only.
-- Financial history is never cascaded away: periods and adjustments RESTRICT deletion of their organization.

create table private.ai_budget_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  period_start timestamptz not null,
  period_end timestamptz not null,
  -- ACTIVE: admits requests within its window · PAUSED: AI paused for this clinic (in-flight requests still settle)
  -- CLOSED: no further admissions (history kept)
  status text not null default 'ACTIVE' check (status in ('ACTIVE','PAUSED','CLOSED')),
  allocated_micro_usd bigint not null default 0 check (allocated_micro_usd >= 0),
  committed_micro_usd bigint not null default 0 check (committed_micro_usd >= 0),
  -- Highest usage warning already sent for the current allocation (0, 80, 90 or 100 percent).
  warned_pct smallint not null default 0 check (warned_pct in (0, 80, 90, 100)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end > period_start),
  unique (organization_id, id),
  -- Periods of one organization never overlap, so "the period containing now()" is unambiguous.
  constraint ai_budget_periods_no_overlap exclude using gist (organization_id with =, tstzrange(period_start, period_end, '[)') with &&)
);
create index ai_budget_periods_org_idx on private.ai_budget_periods (organization_id, period_start desc);

create table private.ai_budget_adjustments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  period_id uuid not null,
  kind text not null check (kind in ('ALLOCATION','INCREASE','DECREASE','TOP_UP','CORRECTION')),
  amount_micro_usd bigint not null check (amount_micro_usd <> 0),
  check ((kind in ('ALLOCATION','INCREASE','TOP_UP') and amount_micro_usd > 0) or (kind = 'DECREASE' and amount_micro_usd < 0) or kind = 'CORRECTION'),
  reason text not null check (char_length(reason) between 3 and 500),
  actor_user_id uuid references auth.users (id) on delete set null,
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 200),
  created_at timestamptz not null default now(),
  foreign key (organization_id, period_id) references private.ai_budget_periods (organization_id, id) on delete restrict
);
create index ai_budget_adjustments_period_idx on private.ai_budget_adjustments (period_id, created_at);

create table private.ai_budget_audit (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations (id) on delete restrict,
  period_id uuid,
  action text not null check (action in ('PERIOD_OPENED','PERIOD_STATUS_CHANGED','PLATFORM_PAUSED','PLATFORM_RESUMED')),
  actor_user_id uuid references auth.users (id) on delete set null,
  reason text not null check (char_length(reason) between 3 and 500),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  -- A period-level entry names a period of its OWN organization (composite tenant FK); platform-wide entries name
  -- neither. A period is never named without its organization (MATCH SIMPLE would otherwise skip the FK).
  foreign key (organization_id, period_id) references private.ai_budget_periods (organization_id, id) on delete restrict,
  check (period_id is null or organization_id is not null)
);
create index ai_budget_audit_org_idx on private.ai_budget_audit (organization_id, created_at desc);

create table private.ai_platform_controls (
  id boolean primary key default true check (id),
  live_ai_paused boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into private.ai_platform_controls (id) values (true) on conflict do nothing;

alter table private.ai_spend_reservations
  add column budget_period_id uuid,
  -- true only for reservations that existed before this migration (they were made without a billing period and must
  -- still be able to expire and settle); never set by the application.
  add column pre_budget boolean not null default false;
update private.ai_spend_reservations set pre_budget = true where organization_id is not null;
-- The period belongs to the reservation's own organization (composite tenant FK), so settling a reservation can only
-- ever change its own clinic's balance.
alter table private.ai_spend_reservations
  add constraint ai_spend_reservations_period_fk foreign key (organization_id, budget_period_id)
    references private.ai_budget_periods (organization_id, id) on delete restrict;
-- Every reservation made for an organization since this migration names the period that admitted it, and a period is
-- never named without its organization (MATCH SIMPLE would otherwise skip the FK). Operator checks without an
-- organization (scripts/live-spend-check.ts) count against the deployment-wide cap only.
alter table private.ai_spend_reservations
  add constraint ai_spend_reservations_org_period check (
    (organization_id is null and budget_period_id is null)
    or (organization_id is not null and (budget_period_id is not null or pre_budget))
  );
-- Per-organization rate limiting and per-period reporting.
create index ai_spend_reservations_org_created_idx on private.ai_spend_reservations (organization_id, created_at desc) where organization_id is not null;
create index ai_spend_reservations_period_idx on private.ai_spend_reservations (budget_period_id, status) where budget_period_id is not null;

alter table private.ai_budget_periods enable row level security;
alter table private.ai_budget_adjustments enable row level security;
alter table private.ai_budget_audit enable row level security;
alter table private.ai_platform_controls enable row level security;
revoke all on private.ai_budget_periods, private.ai_budget_adjustments, private.ai_budget_audit, private.ai_platform_controls from public;
-- Periods are never deleted (history); adjustments and audit entries are append-only, even for the service role.
grant select, insert, update on private.ai_budget_periods, private.ai_platform_controls to service_role;
grant select, insert on private.ai_budget_adjustments, private.ai_budget_audit to service_role;
