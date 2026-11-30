# Chatwoot and Cloudflare webhook connectivity

## Problem

Chatwoot and VeriBot run in separate Docker Compose projects. The Chatwoot callback is currently copied from the browser origin, which can produce a localhost URL that Sidekiq cannot reach. Publish the VeriBot portal and callback through the existing Cloudflare Tunnel while keeping each application on its own Compose network.

## Roles and behavior

- A tenant administrator copies the tenant-specific callback URL from the Assistant channel page.
- The base VeriBot Compose setup continues to support local portal and API access. An opt-in Cloudflare overlay attaches only the Nginx web service to the existing external `chatwoot-tunnel` network with the `veribot` alias. The web service also remains attached to VeriBot's default network so Nginx can reach the API.
- The overlay binds the local web and API ports to loopback and sets `CHATWOOT_WEBHOOK_PUBLIC_ORIGIN` to an HTTPS origin.
- Nginx serves the portal and same-origin API on port 80. Its unadvertised container port 8081 accepts only `POST /webhooks/chatwoot/{tenant UUID}` and forwards the raw request body and Chatwoot signature headers to the API. Other paths return 404 and other methods on the callback path return 405.
- The authenticated setup response includes the full tenant callback URL. If the explicit public origin is blank, an HTTPS `WEB_ORIGIN` supplies the legacy same-origin callback. An HTTP local origin has no public callback and the UI asks the tenant administrator to configure one.
- Cloudflare Tunnel publishes `dev-veribot.veridatapro.com` to `http://veribot:80`, protected by an owner-only Cloudflare Access policy followed by VeriBot sign-in. It publishes `dev-veribot-webhooks.veridatapro.com` to `http://veribot:8081` for signed Chatwoot requests.
- Chatwoot uses its HTTPS URL for inbox discovery and account configuration. A single account webhook subscribed to `message_created` sends inbound events to VeriBot. The Agent Bot is attached to the selected inbox for outbound reply identity and does not send a second callback.
- If the `cloudflare` connector is recreated, an operator attaches it to `chatwoot-tunnel` before testing the routes.

## Failures and safety

- Reject a malformed or non-HTTPS `CHATWOOT_WEBHOOK_PUBLIC_ORIGIN` at API startup. Require the variable when starting the Cloudflare Compose overlay.
- Keep the callback hostname free of Cloudflare Access browser challenges so Chatwoot can post. VeriBot still verifies the raw-body HMAC, timestamp, tenant, and duplicate delivery ID before queueing work.
- Keep the callback listener off host-published ports. It returns no portal or API content.
- Restrict the portal hostname with an Access allow policy for the project owner's email and enable Protect with Access on its tunnel route before publishing it.
- Keep the Cloudflare API and web ports bound to `127.0.0.1` in the overlay. Do not attach the API, worker, database, or upload volume to `chatwoot-tunnel`.
- Use one inbound Chatwoot sender for `message_created` so an account webhook and Agent Bot callback cannot enqueue the same event separately.
- Roll back by pausing the test tenant, restoring its previous Chatwoot callback settings, removing the two Cloudflare routes and DNS records, and restarting the base Compose stack. Keep database and upload volumes.

## Acceptance criteria

- [x] The feature branch is based on the latest `main`, and this story is saved in `docs/specs/chatwoot-cloudflare-connectivity.md`.
- [x] Base Compose behavior stays available for local portal and API access. The Cloudflare overlay validates with the required public HTTPS origin.
- [x] Only the Nginx web container joins `chatwoot-tunnel`, under the `veribot` alias, and it remains on VeriBot's default network.
- [x] The portal route listener serves the portal and same-origin API. The callback listener accepts only the tenant UUID POST path, preserves the body and signature headers, returns 405 for other methods, and returns 404 for other paths.
- [x] The authenticated setup response returns the tenant callback URL from the configured public origin, or from HTTPS `WEB_ORIGIN` when the explicit setting is blank.
- [x] The Assistant channel page copies the returned URL and explains that local HTTP needs a configured public HTTPS origin.
- [x] The portal Cloudflare route requires the owner-only Access policy. The callback route allows Chatwoot to reach VeriBot and relies on the existing webhook HMAC and replay protection.
- [ ] A test Chatwoot inbox delivers one signed `message_created` callback, VeriBot acknowledges it, and the worker posts one grounded reply. Replaying the delivery does not post a second reply.
- [x] The README documents the overlay command, Cloudflare destinations, and how to reattach a recreated connector to `chatwoot-tunnel`.
- [x] The existing `dev-chatwoot.veridatapro.com` route remains operational.

## Verification

- Run lint, API tests, API and web builds, and `docker compose config` for both the base file and the overlay with a valid public HTTPS origin.
- Test the callback listener with a valid UUID path using GET, POST, and an unrelated path. Confirm 405, API-level 401 for an unsigned POST, and 404 respectively. Confirm portal/API paths never return application content on port 8081.
- Confirm a blank setting falls back to an HTTPS `WEB_ORIGIN`, returns no callback for local HTTP, and rejects invalid explicit origins.
- Confirm local portal and API access still work through loopback after starting the base stack.
- After Cloudflare Access and routes are configured, verify owner-only portal sign-in, machine callback reachability, a real test inbox event, duplicate delivery handling, one reply, and the existing Chatwoot route.
