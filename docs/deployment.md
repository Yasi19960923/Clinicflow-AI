# Deployment

> **Status: not deployed.** No Vercel, Supabase or n8n environment was provisioned or verified from this repository. The steps below are the intended, reproducible procedure.

Topology: **Vercel** (Next.js app) · **Supabase** (PostgreSQL + pgvector + optional Auth) · **separately hosted n8n** (Docker/VM or n8n Cloud) · optional external scheduler. Environments: development (local), preview (synthetic data, separate DB), portfolio demonstration (synthetic data, `APP_MODE=demo`). Never point previews at a production database.

## Checklist
1. **Create a Supabase project** (choose a region appropriate for your data-residency assessment). Enable the `vector` extension.
2. **Apply migrations** with the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push` (applies `supabase/migrations/*`). **Do not** apply `supabase/bootstrap/local-shim.sql` — Supabase already provides `auth.*` and the roles. Ensure the `postgres` role can `SET ROLE authenticated` / `service_role` (default on Supabase).
3. **Load synthetic seed data** (portfolio demo only): run `pnpm db:seed` from a trusted machine with `DATABASE_URL` set to the Supabase connection string. Note: on hosted Supabase, seeded local login users are written to `auth.users` directly; prefer creating staff via Supabase Auth and rely on public demo sandboxes instead of shared credentials.
4. **Configure auth redirect URLs** in Supabase Auth (site URL, `/login`, `/reset-password`) if using Supabase Auth; otherwise the built-in local auth is used.
5. **Configure Vercel env vars** (per environment): `DATABASE_URL` (Supavisor transaction pooler), `APP_MODE`, `DEMO_MODE`, `NEXT_PUBLIC_APP_URL`, `APP_SESSION_SECRET`, `CRON_SECRET`, `INTERNAL_API_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, optional provider keys. Keep `LIVE_MESSAGING_ENABLED=false` and `REAL_PATIENT_DATA_ENABLED=false`.
6. **Deploy**: import the repo in Vercel (framework Next.js, `pnpm install --frozen-lockfile`, build `pnpm build`, Node 22).
7. **Verify health**: `GET /api/health` → `{"status":"ok"}`.
8. **Production-build smoke tests**: `E2E_DATABASE_URL=… pnpm test:e2e` against a disposable database, or run the manual demo script (`docs/demo-guide.md`).
9. **Test isolated demo sessions**: Launch Interactive Demo from two browsers; confirm data doesn't cross (Scenario H).
10. **Test authentication**: register/verify/login/reset (requires a real email provider in production, or Supabase Auth).
11. **Verify tenant isolation**: run `pnpm test:db` against a staging copy.
12. **Verify security headers**: `curl -I https://<app>/` shows CSP, HSTS, X-Frame-Options, nosniff.
13. **Deploy n8n** separately (`docker-compose.yml` or n8n Cloud) with `N8N_ENCRYPTION_KEY`, `CLINICFLOW_BASE_URL`, `CLINICFLOW_INTERNAL_API_SECRET`, `CLINICFLOW_CRON_SECRET`, `NODE_FUNCTION_ALLOW_BUILTIN=crypto`, `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, TLS and authentication.
14. **Import workflows**: `n8n import:workflow --separate --input=n8n/workflows`; activate the scheduler workflows (04, 06, 09, 10); switch event workflows to the n8n executor in ClinicFlow → Automations only if n8n should execute them.
15. **Configure optional providers** (OpenAI, WhatsApp, email) in env and Settings → Integrations.
16. **Verify webhook connectivity**: Meta webhook verification (GET challenge) and a signed test event; check `webhook_events`.
17. **Confirm live messaging remains disabled** unless explicitly approved (`/api/health` diagnostics for admins show `liveMessaging: false`).

## Scheduling
Frequent jobs need a scheduler hitting `POST /api/internal/scheduler` with `Authorization: Bearer $CRON_SECRET`. Use n8n WF04/06/09/10, an external cron, or Vercel Cron if your plan allows the required frequency (minute-level cron depends on the Vercel plan — verify current limits). Without any scheduler, demos can use **Run due jobs now** in the Automation Center (disclosed manual trigger).

## Rollback
Vercel instant rollback for the app; migrations are forward-only — ship a compensating migration if needed. Rotate secrets per `SECURITY.md` after any incident.
