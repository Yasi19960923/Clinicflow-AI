# Production readiness

ClinicFlow AI is a **portfolio MVP**, deployed as a free hosted preview (https://clinicflow-ai-azure.vercel.app; mock AI, simulated channels, synthetic data; see [`hosted-preview-evidence.md`](hosted-preview-evidence.md)). It demonstrates production-grade patterns, but the following must be addressed before real use.

## Blockers for real patient data
- Independent regulatory, privacy, security and clinical assessment (see `privacy-and-compliance.md`); UAE data-residency-compliant hosting for DB, backups and logs.
- Live-test every external integration (WhatsApp, OpenAI, email, calendar, social, CRM, Supabase Auth email flows). None is live-verified; on the preview only the Supabase Auth Admin API path (sandbox users) has run for real. Before connecting a key, set the OpenAI project budget and `OPENAI_DAILY_SPEND_CAP_USD`; run `pnpm test:smoke` against every deployment.
- Penetration test and threat-model review by a third party.

## Engineering gaps
| Gap | Recommendation |
|---|---|
| ~~CSP allows `'unsafe-inline'` scripts~~ — **done**: per-request nonce + `'strict-dynamic'` in `proxy.ts` | Remaining: `style-src 'unsafe-inline'` for inline style attributes; consider hashing or refactoring those libraries |
| Realtime by polling | Supabase Realtime channels with RLS (publication already defined) |
| Rate limiting in PostgreSQL | Redis/Upstash or edge rate limiting at scale; WAF/bot protection for public demo |
| Google Calendar OAuth connect flow not implemented | Implement OAuth with `calendar.events` scope, encrypted refresh tokens |
| SSRF guard has no DNS pinning | Resolve + pin IPs, block private ranges at the egress proxy |
| Mock-only AI evals | Run `EVAL_PROVIDER=openai pnpm test:evals` against the chosen model; add red-team sets |
| Retention purge excludes backups/providers | Document backup lifecycle; provider deletion APIs |
| No observability backend | Ship JSON logs to a drain; add metrics/tracing (OpenTelemetry) and alerting on dead-letters |
| Single-region DB | Read replicas, PITR, tested restore |
| Preview runs on free tiers (Supabase Free pauses when idle, no backups; Vercel Hobby non-commercial, daily cron only) | Paid tiers with backups/PITR and a minute-level scheduler (n8n or Vercel Pro) before any real use |
| Function runtime is Node.js 26.x because `engines` is `>=22` | Pin `engines` to the CI-tested major (`22.x`) |
| `vector`, `btree_gist`, `pg_trgm` installed in `public` (Supabase advisor WARN) | Move to an `extensions` schema in a forward migration |
| Email deliverability | SPF/DKIM/DMARC, bounce handling with a real provider |
| CI action SHAs pinned from memory | Confirm SHAs with Dependabot / `gh api` before enabling required checks |
| Docker stack not exercised here | Run `docker compose up` and import workflows in a Docker-capable environment |

## Licensing
No license has been selected for this repository. Third-party: Next.js, React, Tailwind, Radix, Zod, postgres, Recharts, cmdk, sonner, lucide (MIT/ISC); `geist` font (SIL OFL); Noto Sans Arabic (SIL OFL); pgvector (PostgreSQL License); OpenAI SDK (Apache-2.0); **n8n — Sustainable Use License** (fair-code: internal business use permitted; commercial embedding/white-labelling or offering as part of a SaaS requires reviewing n8n's terms/enterprise license). Verify all licenses before commercialization.
