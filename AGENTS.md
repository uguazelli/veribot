# VeriBot project guidance

## Structure
- `apps/api` contains the NestJS API, domain services, persistence, and worker.
- `apps/web` contains the React portal.
- `docs/specs` contains behavior specs and acceptance criteria.
- `infra` contains database migrations and operational configuration.

## Working rules
- Keep tenant IDs explicit in repository calls and enforce PostgreSQL row security for tenant-owned records.
- Keep provider calls behind typed adapters. Never allow model output to call arbitrary URLs or APIs.
- Store credentials encrypted. Do not return stored secrets from API responses or log them.
- Use migrations for schema changes. Keep the database usable from both API and worker processes.
- Use accessible labels, keyboard focus, responsive layouts, and the Veridata design tokens in `apps/web`.
- Add or update focused tests for changed behavior. Run `npm test` and `npm run build` before delivery.

## Specs
For a significant feature, create a short spec from `docs/specs/TEMPLATE.md` with roles, observable behavior, failure cases, and acceptance criteria before implementation.
