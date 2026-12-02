## Summary
<!-- What changed and why. Link issues. -->

## Implementation notes

## Testing evidence
- [ ] `pnpm lint` / `pnpm typecheck`
- [ ] `pnpm test` (unit + security)
- [ ] `pnpm test:db` (RLS / constraints)
- [ ] `pnpm test:integration`
- [ ] `pnpm test:evals`
- [ ] `pnpm test:e2e`

## Screenshots

## Security & privacy checklist
- [ ] No secrets, real patient data or real phone numbers committed
- [ ] New tables have `organization_id`, RLS policies and tenant-aware FKs
- [ ] Server-side permission checks on new endpoints; inputs validated with Zod
- [ ] AI changes keep the deterministic safety policy authoritative

## Deployment limitations
