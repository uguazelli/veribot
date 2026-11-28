# VeriBot

Multi-tenant Chatwoot assistant pilot built with NestJS, React, and PostgreSQL with pgvector.

## Local setup

1. Copy `.env.example` to `.env`. Set `JWT_SECRET`, a 64-character hexadecimal `ENCRYPTION_KEY`, and a non-default bootstrap admin password.
2. Start PostgreSQL with `docker compose up -d db`. The database is available to local development at `127.0.0.1:5432` by default; set `POSTGRES_PORT` and update `DATABASE_URL` if that port is already in use.
3. Install locked workspace dependencies with `npm ci`.
4. Run the portal and API with `npm run dev`.

## Project navigation

- `apps/api/src/main.ts` and `apps/api/src/worker.ts` are the API and background worker entry points. HTTP modules and their controllers live under `apps/api/src/features`; Chatwoot and knowledge jobs live with their feature. PostgreSQL access lives in `apps/api/src/database`.
- `apps/web/src/main.tsx` starts the portal. The app shell and global styles are in `apps/web/src/app`, each screen has a folder under `apps/web/src/features`, and reusable API and form helpers live in `apps/web/src/shared`.
- Run `npm run lint` and `npm run format:check` before committing. Use `npm run lint:fix` and `npm run format` to apply project formatting. Each app workspace exposes the same commands for its own source.

The API applies numbered SQL migrations from `infra/migrations` on startup and records each applied migration. The first configured platform administrator is created at startup from `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD`.

## Deployment

On a managed VPS, create `.env` with production secrets, then run `docker compose up -d --build`. Place a TLS reverse proxy in front of the `web` and `api` services. Use a strong `POSTGRES_PASSWORD`, keep PostgreSQL private, and back up the database and `veribot-uploads` volume. The Chatwoot webhook URL is `/webhooks/chatwoot/{tenant-id}`. Configure the tenant-specific Chatwoot webhook signing secret in VeriBot.

## Current pilot behavior

- Email/password sign-in with a platform-admin bootstrap account and tenant provisioning.
- Tenant settings for Chatwoot, OpenAI, HubSpot access tokens, inboxes, knowledge uploads, and inactivity timing.
- Tenant-filtered knowledge chunks and contact records backed by pgvector and PostgreSQL row-level security.
- Webhook signature validation, duplicate delivery storage, background indexing, grounded text replies, and a delayed private summary note.
- Usage counters and platform token limits in the admin portal.
- Tenant Developer API page with one-time, permission-scoped API keys, an interactive OpenAPI reference, and the read-only v1 usage and inbox endpoints.

Client API keys expire after 90 days. The defaults are 120 requests per minute per source IP, 60 per key, and 240 per tenant. Set `API_RATE_LIMIT_PEPPER` to a dedicated random secret to protect the hashes used for rate-limit subjects; VeriBot falls back to `JWT_SECRET` when it is blank. Set `TRUST_PROXY_HOPS` to the number of trusted HTTPS proxy hops in front of the API; it defaults to `0` so direct callers cannot spoof the IP used for rate limits.

## Pilot limitations

Email verification and password reset delivery are not implemented yet. HubSpot currently uses a private app access token rather than OAuth. Deal creation from qualified conversations, contact identity review, voice note transcription, CRM action controls, summary synchronization to HubSpot, monthly audio quota enforcement, and contact-memory deletion are not complete. The visible workflow toggles are currently presentation-only. Verify supported Chatwoot webhook payloads, account token permissions, and Agent Bot assignment behavior against the pilot instances before enabling live replies.
