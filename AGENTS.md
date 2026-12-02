<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# ClinicFlow AI — repository instructions for engineers and AI agents

ClinicFlow AI is a **portfolio** multi-tenant clinic CRM / booking / AI-assistant / automation platform. It runs on **synthetic data only**. Read `docs/architecture.md` before making structural changes.

## Stack
Next.js 16 App Router · React 19 · TypeScript strict · Tailwind v4 · Radix primitives (shadcn-style) · PostgreSQL 16 + pgvector (Supabase-compatible) · `postgres` driver · Zod 4 · OpenAI SDK (Responses API) · next-intl (EN/AR, RTL) · Vitest · Playwright · pnpm 10.

## Commands
| Task | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Rebuild local DB (shim + migrations + seed) | `pnpm db:reset` |
| Apply new migrations only | `pnpm db:migrate` |
| Regenerate DB row types | `pnpm db:types` |
| Dev server | `pnpm dev` |
| Lint / typecheck | `pnpm lint` · `pnpm typecheck` |
| Unit + security tests | `pnpm test` |
| SQL RLS / constraint tests | `pnpm test:db` |
| DB integration tests | `pnpm test:integration` |
| Deterministic AI evals | `pnpm test:evals` |
| Production build | `pnpm build` |
| E2E (needs a prior build) | `pnpm test:e2e` |
| Run automation jobs once / in a loop | `pnpm worker:run` · `pnpm worker:run --loop` |
| Regenerate n8n workflow JSON | `node scripts/generate-n8n-workflows.mjs` |
| Screenshots of the running app | `pnpm screenshots` |

## Where things live
- `app/` routes only (pages + route handlers). **No business logic in route files** — route handlers validate, authorize, and call `features/*`.
- `features/<domain>/` business logic (services, queries, pure rules). Pure modules (scoring, availability, policy, chunking) must stay I/O-free and unit-tested.
- `lib/` cross-cutting infrastructure: `db` (RLS contexts), `auth`, `api` (handler wrapper, errors), `security`, `permissions`, `observability`, `queue`, `i18n`, `env`.
- `integrations/<provider>/` adapters behind interfaces, each with a mock implementation.
- `supabase/migrations/` forward-only SQL migrations; `supabase/tests/` SQL policy tests; `supabase/bootstrap/local-shim.sql` is **local only**.
- `n8n/workflows/` generated, importable n8n JSON (edit the generator, not the JSON).

## Non-negotiable rules
1. **Tenant isolation**: every tenant table has `organization_id`, RLS, and composite tenant FKs. Never accept `organization_id` from clients — use `requireAuth()`/`requirePage()` which resolves the active org from a validated membership.
2. **DB contexts**: user requests use `withUser(userId, …)` (RLS enforced). `withService` (bypasses RLS) is only for verified webhooks, workers, demo provisioning, auth bootstrap — and every statement must be scoped by an independently verified org id. `asSystem(tx, …)` is only for outbox/jobs side effects inside an already-authorized transaction.
3. **Permissions**: check `can(role, permission)` server-side (`authed({ permission })`). UI visibility is not security.
4. **AI safety**: deterministic `assessSafety()` runs before any model call. Never let model output execute actions directly; mutations go through server-held pending actions confirmed by an explicit customer “YES”. Never claim a booking without a backend success. Do not weaken `features/ai-agent/prompt.ts` safety text; org instructions are tone-only.
5. **Messaging**: all outbound messages go through `sendOutbound()` (consent, opt-out, 24h WhatsApp window, template approval, AI ownership lock, idempotency key). Live sending requires `LIVE_MESSAGING_ENABLED=true` and non-demo mode. Never label simulated delivery as provider-confirmed.
6. **Secrets**: never commit credentials; never log tokens, message bodies or health information (use `log.*`, which redacts). Integration secrets are AES-GCM encrypted and write-only.
7. **Data**: synthetic data only. No real patient data, photos, Emirates IDs or card numbers anywhere (code, fixtures, docs).
8. **Money** is integer fils; **time** is `timestamptz` in UTC, displayed in Asia/Dubai.
9. Validate every external input with Zod; cap body sizes; rate-limit with `enforceRateLimit` (DB-backed, not process memory).
10. Do not disable or skip failing tests; fix the defect. Do not fabricate test output in docs.

## Definition of done for a change
- `pnpm lint && pnpm typecheck && pnpm test` pass; DB changes also pass `pnpm test:db` and `pnpm test:integration`; AI changes pass `pnpm test:evals`; UI flows covered by E2E still pass.
- New migration + RLS policy + test for any new table; `pnpm db:types` re-run.
- Docs updated (`docs/*`, `TASKS.md`, `CHANGELOG.md`) with honest status — "implemented but not live-tested" where applicable.
