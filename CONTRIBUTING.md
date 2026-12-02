# Contributing

1. Read `AGENTS.md` (repository rules) and `docs/architecture.md`.
2. Use a feature branch (`feat/…`, `fix/…`) and conventional commits (`feat:`, `fix:`, `test:`, `docs:`, `security:`, `refactor:`, `chore:`, `ci:`).
3. Local setup: PostgreSQL 16 with pgvector, then `pnpm install && cp .env.example .env.local && pnpm db:reset && pnpm dev`.
4. Before opening a PR run: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:db && pnpm test:integration && pnpm test:evals`, and `pnpm build && pnpm test:e2e` for UI changes.
5. Never commit secrets or real personal/health data. Use clearly fictional identities (`example.com`, `+9715000…`).
6. Fill in the PR template, including testing evidence and deployment limitations.

No open-source license has been selected for this repository yet; all rights reserved by the author until a license is added. Third-party dependencies keep their own licenses (see `docs/production-readiness.md#licensing`).
