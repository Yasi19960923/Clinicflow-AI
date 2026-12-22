# Commercial multi-tenant AI billing: assessment, plan and PR 1

Status: **PR 1 implemented locally, not deployed.** The new migration has **not** been applied to the hosted
database. Live AI is still **off** in every deployment. No payment provider is connected. All data is synthetic.

Goal: several paying clinics share one centrally managed OpenAI key per environment. Each clinic has its own
enforced AI allowance, usage tracking and account controls. The platform owner collects subscriptions and pays the
OpenAI costs.

---

## 1. Phase 0 audit: what already exists (main @ `90ad15e`)

| Component | What it does today | Reuse |
|---|---|---|
| `lib/openai/client.ts` | One server-side client from `OPENAI_API_KEY`. `maxRetries: 0` (`OPENAI_SDK_MAX_RETRIES`). Verified pricing registry `MODEL_PRICING` with dates and sources. Deprecated-model list. Integer micro-USD cost, rounded **up**, at the **uncached** input rate. | Kept as is. It is already "one key per environment, never in the browser". |
| `features/ai-agent/spend.ts` | `guardedLiveCall`: price → reserve the worst case (input bound × uncached rate + max output incl. reasoning, × SDK attempts) → call → settle / release / keep UNCERTAIN / EXPIRED. Atomic conditional `UPDATE` on a deployment-wide **daily** row, in a separate one-connection pool, committed before the call. | **Extended** (PR 1): the same transaction now also reserves against the clinic's billing period. |
| `private.ai_spend_days`, `private.ai_spend_reservations` | Day total and one row per paid request (`organization_id`, kind, model, reserved, charged, status, tokens, correlation id). Server-only (`service_role`). | Kept. Reservations gain `budget_period_id`. They become the source of per-clinic **financial** reporting. |
| `features/ai-agent/live-access.ts` | Live AI only with a key, the org on `LIVE_AI_ORGANIZATION_IDS`, and the org not a demo sandbox. Live orgs are refused by every entry point that names its own org (anonymous widget, machine ingestion). | Kept unchanged. The ledger now re-checks allowlist / sandbox / archived itself. |
| `features/knowledge-base/openai-embeddings.ts` | The only `embeddings.create` call site; goes through `guardedLiveCall`. | Kept; its context type now requires an organization id. |
| `ai_usage_events` | Per-interaction **activity** log (tokens, estimated cost), written inside the request or indexing transaction. Misses an embedding whose document was deleted mid-call and one whose chunk write rolled back. | Kept as the activity log (tokens, mock usage). **No longer used for money.** |
| `ai_configurations.daily_request_budget`, `demo_sessions.ai_requests_*` | Per-clinic request count per day; per-sandbox quota. | Kept unchanged. |
| Notifications (`AI_BUDGET_LIMIT` category, dedup keys) | In-app notices to OWNER / ADMIN. | Reused for 80 / 90 / 100 % warnings. No new category, no external messaging. |
| `OPENAI_ORG_DAILY_BUDGET` env var | Declared in `lib/env.ts`, **not used anywhere**. | Left alone (removal is unrelated cleanup). |
| Subscriptions, plans, invoices, platform-admin role | **None exist.** | Built in PR 2–4. |

Gaps the audit found, all addressed in PR 1 unless noted:
1. Spend was capped only deployment-wide: one clinic could consume the whole day's cap.
2. Per-clinic money reporting used `ai_usage_events`, which has the two known gaps above.
3. No way to pause one clinic's paid AI, no platform kill switch without a redeploy, no per-clinic rate limit on paid requests.
4. The ledger trusted the caller's organization id (it did not re-check the allowlist or sandbox status itself).
5. No billing periods, allocations, top-ups or their audit trail.
6. No subscriptions, invoices, payments or platform administrators (PR 2–4).

## 2. Architecture

```
browser ──► Next.js route (requireAuth → verified org id from membership; never from the body)
              │
              ├─ liveAccessFor(org)            key? allowlisted? not a sandbox?   → else mock provider
              ├─ liveSpendPrecheck(org)        kill switch / day cap / period state (fast, read-only)
              └─ provider round / embedding ─► guardedLiveCall({ orgId })
                                                 │ one ledger transaction (own pool, committed before the call)
                                                 │  1 expire abandoned reservations
                                                 │  2 platform kill switch            → PLATFORM_PAUSED
                                                 │  3 org exists, not archived, not a sandbox, allowlisted → NOT_ELIGIBLE
                                                 │  4 UPDATE period SET committed += worst case
                                                 │      WHERE ACTIVE AND now() in [start,end) AND committed+x <= allocated
                                                 │                                    → NO_ALLOWANCE / ORG_PAUSED / ORG_ALLOWANCE
                                                 │  5 paid requests by this org in the last 60 s < limit → ORG_RATE_LIMIT
                                                 │  6 UPDATE day SET committed += x WHERE committed+x <= cap → GLOBAL_CAP
                                                 │  7 INSERT reservation (day, org, period)
                                                 ▼
                                               OpenAI (only if all of the above committed)
                                                 ▼
                                               settle on the reservation's OWN day and period
                                               (+ 80/90/100 % notice to OWNER/ADMIN, once per threshold)
```

* **One key per environment.** Production, preview and local/test use different keys (or none). The key lives only
  in the server environment (Vercel *Sensitive*, Production scope). It is never in a table, an organization setting,
  a response or a client bundle. Every clinic uses it indirectly through the backend.
* **Organization identity** always comes from a verified membership (`requireAuth`/`requirePage`), a verified webhook,
  or a worker job that carries the org id of the row it processes. The ledger then re-checks eligibility itself, so a
  wrong or forged id is refused before anything is sent and nothing is charged.
* **Both budgets in one transaction.** If either the clinic's period or the deployment-wide day refuses, the whole
  transaction rolls back and OpenAI is not contacted. Lock order is always reservation row → period row → day row,
  so admissions, settlements and allowance changes cannot deadlock each other.
* **Settlement uses the reservation's identifiers.** A request admitted at 23:59:59 on the last day of a period and
  settled after midnight is charged to the period (and UTC day) that admitted it.
* **The deployment-wide daily cap stays** as the global emergency safeguard (`OPENAI_DAILY_SPEND_CAP_USD`).
  The DB kill switch (`private.ai_platform_controls`) adds an immediate stop without a redeploy.
* **Mock mode is unchanged for public sandboxes.** They get the mock provider. They also cannot receive an allowance
  (`openBudgetPeriod` refuses `is_demo`). The ledger refuses them even if a code path ever chose a live provider.
* **Exhaustion never silently degrades to mock in a live clinic.** The turn is handed over to staff with the standard
  customer reply ("a team member will help"). The staff UI and API show the precise reason. CRM, booking and
  conversation history are untouched. Other clinics are unaffected.

### Accounting states (per reservation; summed per period)

| State | Meaning | Counts against allowance and cap |
|---|---|---|
| `RESERVED` | In flight. | At the worst case. |
| `SETTLED` | Provider reported usage. | At the **estimated** cost of that usage (uncached input rate). |
| `UNCERTAIN` | Timeout / network / 5xx / success without usage. | At the worst case (may or may not have been billed). |
| `EXPIRED` | Process died mid-call. | At the worst case. |
| `RELEASED` | Provider rejected it (4xx except 408): not billed. | 0. |

`available = allocated − committed`, where `committed = reserved + settled + uncertain + expired`.
**Provider-reconciled** charges are a separate, deployment-level figure. OpenAI bills the whole key/project, not per
clinic. PR 2 records the monthly provider invoice total next to the ledger total for the same window and shows the
difference. It does **not** invent per-clinic provider amounts. The ledger is a conservative estimate, not the invoice.

## 3. Migration plan (additive; forward-only)

| PR | Migration | Tables / changes |
|---|---|---|
| **1 (this PR)** | `20261207000100_ai_org_budgets.sql` | `private.ai_budget_periods` (explicit `[period_start, period_end)`, `allocated`, `committed`, status, no-overlap exclusion constraint) · `private.ai_budget_adjustments` (append-only allocations / increases / decreases / top-ups / corrections, unique idempotency key) · `private.ai_budget_audit` (append-only status and kill-switch changes) · `private.ai_platform_controls` (kill switch) · `ai_spend_reservations.budget_period_id` (composite `(organization_id, budget_period_id)` FK to the clinic's own period; `pre_budget` marks rows that existed before the migration; a validated check that every new org reservation names a period; two indexes) |
| 2 | planned | `private.platform_admins` (platform-level role, separate from clinic roles) · `subscription_plans` + immutable `subscription_plan_versions` (price snapshots in fils, limits, AI budget, monthly/annual) · `organization_subscriptions` (TRIAL / ACTIVE / PAST_DUE / SUSPENDED / CANCELLED / EXPIRED, current plan version) · `billing_periods` (links a subscription period to its `ai_budget_periods` row) · `platform_audit_log` · `provider_cost_reconciliations` (aggregate only) |
| 3 | planned | `invoices`, `invoice_lines` (integer fils, VAT fields, plan snapshot), `payments` (manual records), `ai_allowance_purchases` (approved top-ups → `TOP_UP` adjustment, idempotent) |
| 4 | planned, after provider selection and approval | `payment_provider_accounts`, `payment_webhook_events` (unique provider event id: duplicates are no-ops), provider references on invoices/payments. No card data is stored. |
| 5 | planned, after compliance assessment | `commercial_channel_authorizations` (explicit per-clinic public-widget / channel approval, separate from `LIVE_AI_ORGANIZATION_IDS` and from the private-showcase flag) |

Money: AED amounts as integer **fils** (`bigint`), AI amounts as integer **micro-USD** (`bigint`). No float columns
and no float arithmetic for balances. Historical usage is never deleted: periods and adjustments `RESTRICT` deletion
of their organization; adjustments and audit rows are not updatable or deletable even by `service_role`.

## 4. Threat model (PR 1 scope, and what later PRs must keep)

| Threat | Control | Test |
|---|---|---|
| A clinic spends another clinic's allowance by sending a different org id | Org id never comes from the client. The ledger charges only the verified org, and only its own period. Cross-org adjustments are impossible (composite FK). | `ai-org-budget` "forged… ids", `06_ai_org_budgets.sql` cross-tenant FK |
| Forged / unknown / sandbox / unlisted org id reaches the ledger | Ledger re-checks: exists, not archived, not `is_demo`, on `LIVE_AI_ORGANIZATION_IDS` → `NOT_ELIGIBLE`, nothing reserved | "refuses forged, unlisted and sandbox organization ids" |
| Public visitor makes a sandbox spend money | Mock provider; sandboxes cannot get an allowance; ledger refuses them; widget still refuses live orgs | sandbox cases + existing widget / showcase suites |
| Concurrent requests (many instances) overspend a clinic | Conditional `UPDATE … WHERE committed + x <= allocated` under the period row lock, in the same transaction as the day row | "concurrent reservations on separate connections" (8 real parallel transactions; a read-then-write mutation admits 8/8 and fails it) |
| Global refusal leaves a clinic charged (or vice versa) | One transaction for both budgets | "a global-cap refusal leaves the clinic's period untouched" |
| Request settles into the wrong billing period | Settlement uses the reservation's `budget_period_id` and `day` | "settles … after a period boundary" |
| Clinic suspended mid-request | In-flight request settles; next one `ORG_PAUSED` | "pausing a clinic mid-request" |
| Runaway platform cost / incident | Kill switch (no redeploy), daily cap, OpenAI project budget | "platform kill switch", existing cap suites |
| One clinic monopolizes the shared key's rate limits | `AI_ORG_LIVE_REQUESTS_PER_MINUTE` (default 60) enforced in the ledger | "rate-limits paid requests per clinic" |
| Duplicate top-up / retried admin request | Unique idempotency key; same key + different change → `CONFLICT`; concurrent duplicates applied once | "applies a duplicated top-up once" |
| Clinic user or anonymous caller reads or edits budgets | `private` schema: no grants to `authenticated` / `anon`, not exposed by the Data API | "clinic users and anonymous requests cannot…", SQL test 06 |
| Tampering with allocation history | Adjustments / audit: `service_role` has SELECT+INSERT only; periods cannot be deleted | SQL test 06, integration test |
| Under-reported clinic spend | Financial reporting reads the ledger, which records every paid call before it is sent | `embedding-spend-ledger` (6 cases now also assert the clinic's period, usage report and analytics cost) |
| Platform cost data leaks to clinics | The clinic allowance card shows **percentages and dates only** | UI (no USD in the card) |
| Usage-less / failed / timed-out provider calls | Kept at worst case (`UNCERTAIN` / `EXPIRED`), released only on a definitive 4xx | "keeps failed, timed-out and usage-less requests distinct" |
| Provider retries unaccounted | SDK retries stay 0; the reservation multiplies by permitted attempts | existing `ai-spend-concurrency` |

Residual risks (accepted for PR 1, documented):
- The existing AI page KPI "Est. cost" still shows USD to OWNER/ADMIN/MANAGER (pre-existing; now from the ledger).
  Whether clinics see USD at all is a PR 3 product decision.
- The rate limit counts reservations started in the last 60 s per clinic; it is not a token-per-minute limiter.
- The OpenAI project budget remains the final backstop. Ledger amounts are estimates under the documented bounds.

## 5. Implementation sequence

1. **PR 1: per-clinic budgets, atomic enforcement, accurate usage reporting** (this PR).
2. **PR 2: subscriptions and platform-admin dashboard.** Platform-admin role and RLS-free server API with explicit
   permission checks. Plans with editable prices / limits and immutable version snapshots (defaults below). Subscription
   state machine; renewal opens the next `ai_budget_periods` row with the plan's AI budget. Admin UI: overview,
   clinics, plans, subscriptions, usage, allocations, audit, platform settings (kill switch). Aggregate provider
   reconciliation. No access to clinical or patient records.
3. **PR 3: clinic Billing & Usage page and manual invoicing.** Invoices / manual payments / approved top-ups; invoice
   PDF; EN/AR RTL.
4. **PR 4: payment provider integration**, only after the provider is selected and approved (see §7).
5. **PR 5: commercial onboarding and public-channel authorization**, only after the compliance assessment (§8).

Proposed plan defaults for PR 2 (all editable by the platform admin; reply counts are **targets, not guarantees**):

| Plan | Monthly | Setup | Internal monthly AI budget | Target replies | Staff | Locations |
|---|---|---|---|---|---|---|
| Starter | AED 999 | AED 2,500 | $10 | ~1,000 | 5 | 1 |
| Growth | AED 1,999 | AED 5,000 | $35 | ~5,000 | 15 | 1 |
| Enterprise | from AED 3,999 | from AED 10,000 | $150 | ~20,000 | configurable | configurable |

## 6. PR 1 details

**Code**
- `supabase/migrations/20261207000100_ai_org_budgets.sql`: see §3.
- `features/ai-agent/spend.ts`:
  - `reserveSpend` adds the kill switch, the eligibility re-check, the period admission and the per-clinic rate limit, all in the same transaction as the day row;
  - `finishReservation` settles the reservation's own period;
  - adds `SpendRefusal` (code `BUDGET_EXCEEDED` + `reason`), `noteUsageLevel` (80 / 90 / 100 %) and `liveSpendPrecheck` (replaces `liveSpendCapReached`);
  - `SpendContext` requires an org id, except the explicit `operatorCheck` used by `scripts/live-spend-check.ts`.
- `features/ai-budget/rules.ts`: pure integer money helpers, usage levels and refusal reasons.
- `features/ai-budget/admin.ts`: `openBudgetPeriod`, `adjustAllowance`, `setPeriodStatus` and `setPlatformLiveAiPaused`. All are idempotent and audited, and none are exposed to clinic users.
- `features/ai-budget/usage.ts`: `orgAiUsage` and `orgLedgerCostMicroUsd`. Both are ledger-based and read through the ledger's own connection, never by switching roles inside a request transaction.
- `scripts/ai-budget.ts` (`pnpm ai:budget`): the operator CLI until the admin dashboard exists. It refuses a non-local database unless `CONFIRM_HOSTED_LEDGER_WRITE=<host>` is set.
- Agent: `budgetHandover(reason)`, with a reason-specific staff notice and `error_code = LIMIT_<reason>`; `AgentTurnResult.limitReason`.
- Draft API: returns the accurate limit message.
- Playground: shows the reason (EN/AR).
- Analytics cost comes from the ledger.
- AI agent page: an **AI allowance** card for OWNER/ADMIN showing percentage used and remaining, period dates, status, threshold messages and an accessible progress bar, in EN/AR RTL. It shows no USD amounts.
- `lib/env.ts`: `AI_ORG_LIVE_REQUESTS_PER_MINUTE` (default 60).

**Behaviour change to note.** A live clinic now also needs an **ACTIVE billing period with an allocation**. Without one, its paid requests are refused (`NO_ALLOWANCE`) and conversations go to staff. In the hosted preview nothing changes, because no organization is live.

**Deployment order (when approved):**
1. Apply the migration to the hosted DB (`pnpm db:push:hosted`, dry run then `--apply`; separate approval).
2. Merge and deploy.

If the code is deployed first, mock clinics are unaffected and the allowance card is hidden. A live clinic's paid requests would fail closed (precheck error → handover) until the migration is applied.

**Owner release checklist** (every step is the owner's; the commands match `docs/deployment.md` §3). Rehearsed locally on 2026-12-22: `pnpm db:rehearse:hosted` applied 12/12 migrations including this one through Supabase CLI 3.2.0, a second dry run reported "up to date", and the SQL policy tests passed 7/7 on the pushed schema.
1. Back up the hosted database:
   ```bash
   npx supabase@3.2.0 db dump --remote="$SUPABASE_DB_URL" -f schema-$(date +%F).sql
   ```
   ```bash
   npx supabase@3.2.0 db dump --remote="$SUPABASE_DB_URL" --data-only -f data-$(date +%F).sql
   ```
2. Dry run. It should list only `20261207000100_ai_org_budgets.sql`; if it lists any other migration, stop and find out why first:
   ```bash
   SUPABASE_DB_URL='postgresql://…' pnpm db:push:hosted
   ```
3. Apply:
   ```bash
   SUPABASE_DB_URL='postgresql://…' CONFIRM_HOSTED_MIGRATION=<db host> pnpm db:push:hosted --apply
   ```
4. Check in the Supabase SQL editor:
   ```sql
   select to_regclass('private.ai_budget_periods'), to_regclass('private.ai_budget_adjustments'), to_regclass('private.ai_budget_audit'), to_regclass('private.ai_platform_controls');
   select conname, convalidated from pg_constraint where conname in ('ai_spend_reservations_org_period', 'ai_spend_reservations_period_fk');
   select live_ai_paused from private.ai_platform_controls;   -- one row, false
   select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema = 'private' and table_name like 'ai_budget%' and grantee <> 'postgres';   -- service_role only
   ```
5. Merge PR #11, then confirm the Vercel production deployment is READY.
6. Smoke test the deployment:
   ```bash
   SMOKE_BASE_URL=https://clinicflow-ai-azure.vercel.app SMOKE_DEMO=1 pnpm test:smoke
   ```
7. Launch a demo sandbox and confirm the AI agent page shows the mock provider and no "AI allowance" card (sandboxes never get an allowance).
8. If anything fails, follow the rollback below.

**Rollback.**
- Code: revert the merge commit and redeploy.
- Migration: it is additive. Old code ignores the new tables. Reservations that already exist when it runs are marked `pre_budget` and keep a null period; they still expire and settle (rehearsed locally: one expired and one in-flight legacy row, both finished, day total correct). The check `ai_spend_reservations_org_period` requires a period on every **new** org reservation, and the old code inserts org reservations without one. **So before reverting the code, drop that constraint:** `alter table private.ai_spend_reservations drop constraint ai_spend_reservations_org_period;`. This only matters once live AI is on. (Rehearsed locally: with the constraint in place an old-code reservation without a period is refused; after dropping it the same insert and its settlement succeed.)
- Emergency stop without a rollback: `pnpm ai:budget platform-pause --reason "…"`, or `OPENAI_DAILY_SPEND_CAP_USD=0` plus a redeploy.

## 7. Payment providers (PR 4): not evaluated yet

No gateway has been evaluated or contacted in PR 1. Before PR 4, verify against each provider's current official
documentation and a sandbox account (Ziina and other UAE-supported gateways): recurring subscriptions or tokenized
re-charges, payment links, webhook signature verification, refunds, AED settlement, failed-payment retries and
dunning. Unsupported features will not be assumed. Manual invoicing (PR 3) works without any gateway. No live payment
account is connected without approval, and raw card data is never stored.

## 8. Commercial readiness (outline; detailed in a later PR, nothing here is a compliance claim)

A real UAE clinic deployment additionally needs:
- commercial hosting plans (Vercel Pro or equivalent, Supabase paid tier with PITR backups);
- a healthcare data-residency and processing assessment (UAE federal and emirate-level health data rules);
- data-processing agreements with each processor (OpenAI API data controls and retention options, hosting, email);
- backup and restore drills; security monitoring and alerting; an incident-response runbook; retention and deletion schedules;
- an independent security review of tenant isolation;
- an n8n licence assessment if n8n is used commercially (it is local, free and optional here).

**No regulatory compliance is claimed.** Real patient data stays prohibited (`REAL_PATIENT_DATA_ENABLED` refuses to boot).
