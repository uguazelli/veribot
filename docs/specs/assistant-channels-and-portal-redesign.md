# Assistant channels and portal redesign

## Problem

Chatwoot is currently presented as the only conversation entry point and its settings are spread across separate integration and inbox screens. A tenant that already owns a CRM or messaging application also needs a supported way to send a message to VeriBot and receive a grounded reply. The portal should make the active channel, connection health, and next setup action clear without making users re-enter saved credentials.

## Roles and behavior

- A tenant administrator can configure Chatwoot credentials, automatically discovered account and Agent Bot, allowed inboxes, and callback URL from one screen. See [Chatwoot setup discovery](chatwoot-setup-discovery.md) for the user-token and Agent Bot-token distinction and legacy migration steps.
- A tenant administrator can select Chatwoot, Direct API, or pause the assistant. Only one channel is active at a time. Switching channels increments a connection revision so queued work from the previous channel is discarded.
- Existing tenants with a connected Chatwoot integration remain on Chatwoot after migration. Empty legacy inbox configuration continues to mean all Chatwoot inboxes until the tenant saves an explicit selection.
- A tenant administrator can select the platform OpenAI key or a workspace OpenAI key, and save a HubSpot private app token on the shared AI and CRM screen. This story stores the HubSpot credential; CRM contact and deal writes are not implemented here.
- A client API key with `assistant:reply` can call `POST /api/client/v1/assistant/replies` with UUID `conversationId`, UUID `messageId`, and up to 4,000 characters of text.
- The Direct API returns `answered` with a reply or `needs_human` with a null reply. It uses the workspace knowledge index and the last 12 stored turns for that tenant and conversation.
- Repeating a completed request with the same message ID and payload returns the stored result. Reusing a message ID with different content, or starting another turn for a conversation that is still processing, returns `409`.
- Direct API conversation data expires according to the tenant retention setting. Monthly token use is reserved transactionally across Direct API, Chatwoot, and summary generation.
- Portal navigation uses links with hash routes so menu items support browser history, deep links, keyboard use, and refresh.

## Failures and safety

- The API key guard derives tenant scope from the verified key. All Direct API history, knowledge, quota, and idempotency queries include that tenant ID.
- An invalid or stale Chatwoot signature is rejected. A paused tenant or inactive Chatwoot channel is acknowledged without enqueuing message work.
- Chatwoot inbox choices are fetched server-side and checked against the configured account before saving. Saved secrets remain encrypted and are never returned by setup endpoints.
- A Chatwoot worker checks tenant activation, channel, connection revision, selected inbox, and human assignment before it sends a public response.
- A reply is not generated when the knowledge index has no supporting content or when the model selects a human handoff.
- The Direct API fails closed if AI credentials are unavailable, the tenant is paused, the active channel is not Direct API, or the token budget cannot be reserved.
- Duplicate and concurrent writes are constrained by database uniqueness and a tenant-scoped reservation transaction.
- Direct API clients must keep API keys server-side and send requests over HTTPS.

## Acceptance criteria

- [x] The tenant portal offers Chatwoot, Direct API, and pause options with one active channel at a time.
- [x] Chatwoot URL, discovered account and Agent Bot, separate user and Agent Bot tokens, signing secret, inbox selection, and callback URL appear together.
- [x] Chatwoot inboxes are fetched from the configured account and are stored as tenant-scoped inbox records.
- [x] The Direct API reply route is permission-scoped, documented in OpenAPI, and linked from the developer page.
- [x] Direct API requests are idempotent by message ID, reject changed payloads, and prevent concurrent turns in one conversation.
- [x] Direct API conversation history is tenant and conversation scoped and is retained for the configured period.
- [x] AI use is reserved under monthly limits, and replies are capped by the configured per-request limit.
- [x] Channel changes invalidate older queued and in-flight Chatwoot work.
- [x] The left navigation has working, keyboard-operable links and a responsive mobile drawer.
- [x] Setup progress and service status reflect configured workspace state rather than decorative progress values.
- [x] Review the desktop channel and AI/CRM screens and verify navigation links and keyboard focus.
- [ ] Review the responsive layout and mobile drawer at an emulated mobile viewport.
- [ ] Verify two live Chatwoot accounts and live OpenAI/HubSpot tenant configurations before production pilot use.

## Verification

Completed for this implementation:

- `npm run lint` passed.
- `npm run build` passed for the API and web workspaces. Vite reports that the Swagger UI page chunk exceeds 500 kB.
- `npm test` passed: 4 suites and 17 tests.
- `git diff --check` passed.
- Local Docker Compose services (API, worker, database, and web) were running, and migration `003_assistant_channels.sql` was recorded as applied.
- The desktop portal rendered; channel navigation changed routes, and keyboard focus moved through navigation links.

Still required before the pilot:

- Review the responsive portal at an emulated mobile viewport.
- Test two isolated tenants with live Chatwoot, OpenAI, and HubSpot test configurations. No external integration credentials were available for this verification pass.
- Exercise the remaining live Chatwoot checks: inbox selection, webhook signature and duplicate delivery, channel switching during generation, human takeover, and inactivity timer reset.
- Implement HubSpot contact/deal writes and CRM action controls, voice-note transcription and audio quota enforcement, email verification and password-reset delivery, and contact-memory deletion. These remain broader pilot work and are not delivered by this story.
