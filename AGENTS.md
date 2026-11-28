# VeriBot project guidance

VeriBot is a multi-tenant Chatwoot assistant built with NestJS, React, and PostgreSQL with pgvector. See [the README](README.md) for setup and current pilot limitations.

## Project map

- `apps/api/src/main.ts` and `apps/api/src/worker.ts` are the NestJS API and job-worker entry points. Each HTTP feature has its own module and controller under `apps/api/src/features`; Chatwoot conversation jobs and knowledge indexing handlers live with their features. `apps/api/src/worker/context.ts` shares worker database helpers, and PostgreSQL access lives under `apps/api/src/database`.
- `apps/web/src/main.tsx` starts the React app, `apps/web/src/app` owns the shell and global styles, and each screen lives in its own folder under `apps/web/src/features`. Reusable API and form helpers live in `apps/web/src/shared`. Reuse the Veridata palette and styles in `apps/web/src/app/style.css`. Keep forms labeled, keyboard accessible, and usable on small screens.
- `infra/migrations` contains database schema changes. When adding a migration, make sure the application applies it to existing databases. Keep the schema compatible with the API and worker.
- `docs/specs` contains feature specs and acceptance criteria. Use `docs/specs/TEMPLATE.md` for substantial behavior changes. Describe roles, expected behavior, failures, and how to verify the change.

## Data and integrations

- Derive tenant scope from the authenticated session or verified integration. Keep it explicit in SQL and background jobs. Apply row-level security to tenant-owned records, including knowledge and conversation data.
- Verify Chatwoot signatures against the raw body. Keep webhook and job processing safe when deliveries repeat. Recheck that the bot owns the conversation before sending a public reply.
- Use server-side provider adapters for Chatwoot, OpenAI, and HubSpot. Validate model-suggested CRM actions against tenant settings and contact identity before writing. Keep provider endpoints under application control.
- Keep credentials encrypted and out of API responses, logs, and commits. Use `.env` for local values and leave credential fields blank in `.env.example`.

## Development and verification

- Run `npm ci` from the repository root to install the locked dependencies and `npm run dev` to start the API and web portal.
- Use `npm run lint` and `npm run format:check` to review source style. Run `npm run lint:fix` and `npm run format` to apply fixes. These scripts are also available from each app workspace.
- Use `npm run build` for both workspaces, or `npm run build --workspace @veribot/web` for the portal alone. Use `docker compose build web` to verify web image changes.
- Use `npm test` to run the API Jest suite when it has tests for the change. For integration changes, exercise the affected flow with test accounts or fixtures and report what you verified.
