# VeriBot

Multi-tenant Chatwoot assistant pilot built with NestJS, React, and PostgreSQL with pgvector.

## Local setup

1. Copy `.env.example` to `.env`. Set `JWT_SECRET`, a 64-character hexadecimal `ENCRYPTION_KEY`, a non-default bootstrap admin password, `PORTAL_PUBLIC_ORIGIN` to the public VeriBot portal origin, and `CHATWOOT_WEBHOOK_PUBLIC_ORIGIN` to the public HTTPS webhook origin. Ensure the external Docker network `veribot.network` exists, creating it with `docker network create veribot.network` if needed.
2. Start PostgreSQL with `docker compose up -d db`. The database is available to local development at `127.0.0.1:5432` by default; set `POSTGRES_PORT` and update `DATABASE_URL` if that port is already in use.
3. Install locked workspace dependencies with `npm ci`.
4. Run the portal and API with `npm run dev`.

## Project navigation

- `apps/api/src/main.ts` and `apps/api/src/worker.ts` are the API and background worker entry points. HTTP modules and their controllers live under `apps/api/src/features`; Chatwoot and knowledge jobs live with their feature. PostgreSQL access lives in `apps/api/src/database`.
- `apps/web/src/main.tsx` starts the portal. The app shell and global styles are in `apps/web/src/app`, each screen has a folder under `apps/web/src/features`, and reusable API and form helpers live in `apps/web/src/shared`.
- Run `npm run lint` and `npm run format:check` before committing. Use `npm run lint:fix` and `npm run format` to apply project formatting. Each app workspace exposes the same commands for its own source.

The API applies numbered SQL migrations from `infra/migrations` on startup and records each applied migration. The first configured platform administrator is created at startup from `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD`.

## Deployment

On a managed VPS, create `.env` with production secrets and the public webhook origin, ensure the external `veribot.network` network exists, then run `docker compose up -d --build`. Use a strong `POSTGRES_PASSWORD`, keep PostgreSQL private, and back up the database and `veribot-uploads` volume. Configure the tenant-specific Chatwoot webhook signing secret in VeriBot.

### Development access through the existing Cloudflare Tunnel

Set `CHATWOOT_WEBHOOK_PUBLIC_ORIGIN=https://dev-veribot-webhooks.veridatapro.com` in `.env`, then start VeriBot with `docker compose up -d --build`. The local portal at `http://localhost:8080` and API at `http://localhost:3000` are bound to loopback. Only the web container joins the external `veribot.network` network, where it is reachable as `veribot`.

Publish `dev-veribot.veridatapro.com` to `http://veribot:80` and `dev-veribot-webhooks.veridatapro.com` to `http://veribot:8081`. The webhook route must accept requests without an Access browser challenge. Configure the Agent Bot callback URL shown in VeriBot and assign that bot to the selected inboxes. Do not configure an account webhook for the same `message_created` event.

The development portal uses a Cloudflare Access bypass, so visitors reach VeriBot's own sign-in without a separate owner-only login. The previous owner-only policy remains available for rollback; bypassed requests are not enforced or logged by Cloudflare Access.

The existing `cloudflare_tunnel` container must be attached to `veribot.network`. If it is recreated and is no longer attached, run `docker network connect veribot.network cloudflare_tunnel` after the container starts. Cloudflare's tunnel routes use the `veribot` web alias and continue to route Chatwoot to `http://chatwoot:3000`.

Use a Chatwoot user access token to discover accounts and inboxes, and the assigned Agent Bot access token to send public replies. Existing account-webhook connections need a pause-and-migrate step before changing the saved webhook secret.

## Current pilot behavior

- Email/password sign-in with a platform-admin bootstrap account and tenant provisioning.
- Tenant settings for a single active conversation channel (Chatwoot or Direct API), OpenAI provider choice, HubSpot credentials, knowledge uploads, and inactivity timing.
- Tenant-filtered knowledge chunks and contact records backed by pgvector and PostgreSQL row-level security.
- Chatwoot webhook signature validation, duplicate delivery storage, tenant-scoped grounded text replies, per-conversation history, and delayed private summaries.
- Usage counters and platform token limits in the admin portal.
- Tenant Developer API page with one-time, permission-scoped API keys, an interactive OpenAPI reference, usage and inbox endpoints, and a synchronous grounded reply endpoint for Direct API callers.
- Bot activity for tenant admins and platform admins, with reply timelines, Chatwoot delivery outcomes, Direct API cache hits, and sanitized setup errors. Platform-admin access to a detail is audited.

Client API keys expire after 90 days. The defaults are 120 requests per minute per source IP, 60 per key, and 240 per tenant. Set `API_RATE_LIMIT_PEPPER` to a dedicated random secret to protect the hashes used for rate-limit subjects; VeriBot falls back to `JWT_SECRET` when it is blank. Set `TRUST_PROXY_HOPS` to the number of trusted HTTPS proxy hops in front of the API; it defaults to `0` so direct callers cannot spoof the IP used for rate limits.

Open **Bot activity** in the portal to inspect new requests. Activity is kept for at most 30 days, or less if the tenant's retention setting is shorter; it is not backfilled. Generated replies may contain customer information. Recognizable credentials are masked, but the masking is not a guarantee that every secret is detected. An “Accepted by Chatwoot” result confirms Chatwoot accepted the request, while “Delivery unconfirmed” means the conversation should be checked before another send.

## Pilot limitations

Invitation, password reset, and email-change links are single-use and expire. VeriBot does not email them: platform admins copy and share the links securely. Purging a workspace removes VeriBot records and uploaded knowledge; it does not delete records from external CRM systems or database backups. HubSpot currently uses a private app access token rather than OAuth. Automatic contact and deal creation from qualified conversations, CRM action controls, voice note transcription, monthly audio quota enforcement, and contact-memory deletion are not complete. The Direct API accepts text turns only; the caller is responsible for delivering returned replies to its own channel. Verify supported Chatwoot webhook payloads, account token permissions, and Agent Bot assignment behavior against the pilot instances before enabling live replies.

The default Compose PostgreSQL user is a superuser, which bypasses row-level security. VeriBot also scopes its queries by tenant, but a production deployment should use separate non-superuser, non-`BYPASSRLS` application and worker roles before relying on PostgreSQL row-level security as a second boundary.

For channel setup and reply API behavior, see [the assistant channels spec](docs/specs/assistant-channels-and-portal-redesign.md). The reply endpoint is `POST /api/client/v1/assistant/replies` and requires the `assistant:reply` API key permission.
