# Simplify Chatwoot connection setup

## Problem

Setting up Chatwoot currently asks users to find account and Agent Bot IDs before they can connect. The access token field also fails to distinguish a Chatwoot user token from an Agent Bot token. Make setup easier while retaining account isolation and reliable bot ownership.

## Roles and behavior

- A tenant admin enters a Chatwoot HTTPS URL and a Chatwoot user access token. Help beside each credential explains where to find it, which token type is needed, and which webhook sender's signing secret to copy. Help works with keyboard, touch, and small screens and never reveals stored credentials.
- Discover the accounts available to the token through a supported Chatwoot API, checking the actual response for the deployed Chatwoot version. Automatically select a single account; offer an explicit choice when multiple accounts are available. If discovery is unsupported, provide a labeled manual account ID fallback.
- Load inboxes only for the selected account. Show names and channels; preserve selections only if they still belong to that account. An account change clears stale inbox and bot selections.
- Investigate Chatwoot's supported API and actual authorization behavior to determine whether the assigned bot can be discovered per inbox and which credential identifies outgoing bot messages. If available, display the assigned bot and derive its ID; otherwise provide a clear manual fallback. Never silently assume a bot ID or claim that a user-token sender field guarantees bot identity.
- Save the verified account ID internally and continue to validate incoming events, histories, inboxes, and replies against that account and tenant. Preserve working existing configurations and encrypted credentials. Do not expose stored tokens or secrets in responses or logs.
- Use the signing secret belonging to the configured webhook sender. Keep one callback sender for the same event to avoid duplicate deliveries. Explain the distinction between account webhooks and Agent Bot callbacks in the UI and setup documentation after confirming the supported deployment flow.

## Failures and safety

- Distinguish unreachable host, invalid token, insufficient permission, no available accounts, no inboxes, unsupported discovery, and upstream failures with actionable messages; do not treat every failure as an invalid token.
- Do not leak tokens to a different host after redirects. Validate configured URLs and account access and preserve existing webhook verification, tenant isolation, and human-takeover checks.
- Do not activate an unverified connection or modify Chatwoot inboxes, bot assignments, or webhooks during discovery. On changes to account or inboxes, reject stale IDs and invalidate queued work as required by the existing channel revision.

## Implementation handoff

- Portal and validation: `apps/api/src/features/portal/portal.service.ts` and the integrations controller; add typed provider functions rather than placing credentials in the browser beyond the initial form submission.
- Bot identity and reply behavior: `apps/api/src/features/conversations/conversations.worker.ts`; verify actual Chatwoot API behavior and preserve the current conversation and tenant scope checks.
- UI: `apps/web/src/features/channels/AssistantChannelPage.tsx` and its stylesheet. The initial help controls for user token and signing secret are implemented on this branch; improve them as account/bot discovery evolves.
- Confirm API endpoint and response shapes against the pilot Chatwoot instance and official documentation before choosing the final discovery approach; support multiple accounts and self-hosted installations.

## Acceptance criteria

- [ ] A user token discovers available accounts, automatically selects a sole account, and offers an explicit selector for multiple accounts, with manual fallback when unavailable.
- [ ] Inboxes and any detected bot belong to the selected account; changing accounts clears stale selections.
- [ ] Bot identification and outgoing message identity are verified against Chatwoot and the UI only requires a bot ID if discovery is unavailable or needed.
- [ ] Existing tenant configurations remain usable; verified account scope is retained in all webhook, retrieval, and reply checks.
- [ ] Help identifies user token versus bot token, signing-secret source, and setup steps; it is accessible with keyboard, touch, and screen readers.
- [ ] Failures identify the relevant corrective action without revealing secrets, and discovery makes no changes in Chatwoot.

## Verification

- Test no, one, and multiple accessible accounts; invalid user and bot tokens; insufficient permissions; timeouts; invalid responses; and fallback behavior using fixtures and a pilot instance.
- Test two tenants using different Chatwoot accounts, stale IDs after account changes, webhook account mismatches, existing saved connections, human takeover, and bot sender identity for an actual reply.
- Run lint, builds, API tests, and focused integration tests. Review the setup at desktop and mobile widths, including keyboard focus and help controls.

## Status

Spec and credential help controls created on `feat/chatwoot-setup-discovery`. Account discovery and bot identification are not implemented or verified yet.
