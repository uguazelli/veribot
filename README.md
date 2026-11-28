# VeriBot

Multi-tenant Chatwoot assistant pilot built with NestJS, React, and PostgreSQL with pgvector.

## Local setup

1. Copy `.env.example` to `.env`. Set `JWT_SECRET`, a 64-character hexadecimal `ENCRYPTION_KEY`, and a non-default bootstrap admin password.
2. Start PostgreSQL with `docker compose up -d db`.
3. Install workspace dependencies with `npm install`.
4. Run the portal and API with `npm run dev`.

The API applies `infra/migrations/001_initial.sql` on startup. The first configured platform administrator is created at startup from `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD`.

## Deployment

On a managed VPS, create `.env` with production secrets, then run `docker compose up -d --build`. Place a TLS reverse proxy in front of the `web` and `api` services. Use a strong `POSTGRES_PASSWORD`, keep PostgreSQL private, and back up the database and `veribot-uploads` volume. The Chatwoot webhook URL is `/webhooks/chatwoot/{tenant-id}`. Configure the tenant-specific Chatwoot webhook signing secret in VeriBot.

## Current pilot behavior

- Email/password sign-in with a platform-admin bootstrap account and tenant provisioning.
- Tenant settings for Chatwoot, OpenAI, HubSpot access tokens, inboxes, knowledge uploads, and inactivity timing.
- Tenant-filtered knowledge chunks and contact records backed by pgvector and PostgreSQL row-level security.
- Webhook signature validation, duplicate delivery storage, background indexing, grounded text replies, and a delayed private summary note.
- Usage counters and platform token limits in the admin portal.

## Pilot limitations

Email verification and password reset delivery are not implemented yet. HubSpot currently uses a private app access token rather than OAuth. Deal creation from qualified conversations, contact identity review, voice note transcription, CRM action controls, summary synchronization to HubSpot, monthly audio quota enforcement, and contact-memory deletion are not complete. The visible workflow toggles are currently presentation-only. Verify supported Chatwoot webhook payloads, account token permissions, and Agent Bot assignment behavior against the pilot instances before enabling live replies.
