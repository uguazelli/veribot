# Chatwoot and Cloudflare webhook connectivity

The callback network described here remains in use. The later [Chatwoot setup discovery story](chatwoot-setup-discovery.md) replaces this story's account-webhook setup with an Agent Bot callback for new connections.

## Problem

Chatwoot and VeriBot run in separate Docker Compose projects. The Chatwoot callback is currently copied from the browser origin, which can produce a localhost URL that Sidekiq cannot reach. Publish the VeriBot portal and callback through the existing Cloudflare Tunnel while keeping each application on its own Compose network.

## Roles and behavior

- A tenant administrator copies the tenant-specific callback URL from the Assistant channel page.
- The single VeriBot Compose file attaches the Nginx web service to the existing external `veribot.network` network with the `veribot` alias. The web service also remains attached to VeriBot's default network so Nginx can reach the API.
- Compose binds the local web and API ports to loopback and requires `CHATWOOT_WEBHOOK_PUBLIC_ORIGIN` to be set to an HTTPS origin.
- Nginx serves the portal and same-origin API on port 80. Its unadvertised container port 8081 accepts only `POST /webhooks/chatwoot/{tenant UUID}` and forwards the raw request body and Chatwoot signature headers to the API. Other paths return 404 and other methods on the callback path return 405.
- The authenticated setup response includes the full tenant callback URL. If the explicit public origin is blank, an HTTPS `WEB_ORIGIN` supplies the legacy same-origin callback. An HTTP local origin has no public callback and the UI asks the tenant administrator to configure one.
- Cloudflare Tunnel publishes `dev-veribot.veridatapro.com` to `http://veribot:80`. A portal-only Cloudflare Access bypass removes the additional owner-only sign-in; users still sign in to VeriBot. The separate `dev-veribot-webhooks.veridatapro.com` route publishes `http://veribot:8081` for signed Chatwoot requests.
- Chatwoot uses its HTTPS URL for inbox discovery and account configuration. The Agent Bot sends inbound callbacks and is attached to the selected inbox for outbound reply identity. Do not also configure an account webhook for the same events.
- The `cloudflare_tunnel` connector and VeriBot web service share `veribot.network`.

## Failures and safety

- Reject a malformed or non-HTTPS `CHATWOOT_WEBHOOK_PUBLIC_ORIGIN` at API startup. Require the variable in Compose.
- Keep the callback hostname free of Cloudflare Access browser challenges so Chatwoot can post. VeriBot still verifies the raw-body HMAC, timestamp, tenant, and duplicate delivery ID before queueing work.
- Keep the callback listener off host-published ports. It returns no portal or API content.
- The portal hostname is reachable without Cloudflare Access authentication; VeriBot's own session and tenant authorization protect its application APIs. The retained owner-only Access policy can be restored by removing the portal bypass policy. Cloudflare Access does not enforce or log requests matching a bypass rule.
- Keep the API and web ports bound to `127.0.0.1`. Do not attach the API, worker, or database to `veribot.network`.
- Use one inbound Chatwoot sender for `message_created` so an account webhook and Agent Bot callback cannot enqueue the same event separately.
- Roll back by pausing the test tenant, restoring its previous Chatwoot callback settings, and removing the two Cloudflare routes and DNS records. Keep database and upload volumes.

## Acceptance criteria

- [x] The feature branch is based on the latest `main`, and this story is saved in `docs/specs/chatwoot-cloudflare-connectivity.md`.
- [x] Compose supports local portal and API access and validates with the required public HTTPS origin.
- [x] Of VeriBot's services, only Nginx joins `veribot.network`, under the `veribot` alias, and it remains on VeriBot's default network.
- [x] The portal route listener serves the portal and same-origin API. The callback listener accepts only the tenant UUID POST path, preserves the body and signature headers, returns 405 for other methods, and returns 404 for other paths.
- [x] The authenticated setup response returns the tenant callback URL from the configured public origin, or from HTTPS `WEB_ORIGIN` when the explicit setting is blank.
- [x] The Assistant channel page copies the returned URL and explains that local HTTP needs a configured public HTTPS origin.
- [x] The portal opens without the owner-only Cloudflare sign-in, and its authenticated API rejects anonymous requests. The callback route allows Chatwoot to reach VeriBot and relies on the existing webhook HMAC and replay protection.
- [ ] A test Chatwoot inbox delivers one signed `message_created` callback, VeriBot acknowledges it, and the worker posts one grounded reply. Replaying the delivery does not post a second reply.
- [x] The README documents the Compose command, Cloudflare destinations, and how to reattach a recreated connector to `veribot.network`.
- [x] The existing `dev-chatwoot.veridatapro.com` route remains operational.

## Verification

- Run lint, API tests, API and web builds, and `docker compose config` with a valid public HTTPS origin.
- Test the callback listener with a valid UUID path using GET, POST, and an unrelated path. Confirm 405, API-level 401 for an unsigned POST, and 404 respectively. Confirm portal/API paths never return application content on port 8081.
- Confirm a blank setting falls back to an HTTPS `WEB_ORIGIN`, returns no callback for local HTTP, and rejects invalid explicit origins.
- Confirm local portal and API access still work through loopback after starting the stack.
- Verify portal sign-in and API authorization, machine callback reachability, a real test inbox event, duplicate delivery handling, one reply, and the existing Chatwoot route.

On 2026-12-01, the portal-only Access bypass was enabled while keeping the previous owner policy for rollback. A fresh browser opened the VeriBot sign-in directly. Unauthenticated portal setup and invalid login requests returned 401, the callback root returned 404, an unsigned webhook returned 401, and the Chatwoot hostname returned 200. A successful VeriBot login was not tested in this check.
