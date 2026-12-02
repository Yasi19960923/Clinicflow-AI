# Project plan — ClinicFlow AI

Goal: a working, honest, portfolio-grade multi-tenant clinic communication/CRM/booking/automation platform (synthetic data only), per the master specification.

## Decisions (with the user)
- Database: local PostgreSQL 16 + pgvector with a Supabase-compatible auth shim; migrations deployable to Supabase; no hosted project created.
- Delivery: push branch `claude/clever-lovelace-xse4is` and open a pull request; no auto-merge; no deployment (documented only).

## Phases
| Phase | Scope | Status |
|---|---|---|
| 0 | Repository inspection, plan, conventions | Done |
| 1 | Next.js foundation, design system, brand, landing, app shell, test tooling | Done |
| 2 | Migrations, RLS, auth (local + Supabase-ready), tenancy, seed, demo sandboxes, onboarding | Done |
| 3 | CRM: leads, contacts, scoring, Kanban, CSV import/export, duplicates/merge, services | Done |
| 4 | Booking engine, calendar views, concurrency protection | Done |
| 5 | Inbox, widget, WhatsApp simulator, handover lock | Done |
| 6 | AI agent (mock + OpenAI), RAG, AI center, evals | Done (OpenAI not live-tested) |
| 7 | Outbox, jobs, reminders, follow-ups, automation center, n8n workflows | Done (n8n verified via CLI) |
| 8 | WhatsApp/email/social/calendar/CRM adapters, integration settings | Done (live paths not tested) |
| 9 | Analytics, notifications, mobile/RTL/a11y | Done (dashboard body strings EN only) |
| 10 | Security & QA: SQL, integration, security, E2E tests | Done |
| 11 | CI, docs, screenshots, audit, PR | Done except CI run on GitHub |

Detailed checklist and resume notes: `TASKS.md`. Architecture: `docs/architecture.md`.
