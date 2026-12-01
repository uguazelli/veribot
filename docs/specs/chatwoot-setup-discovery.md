# Simplify Chatwoot connection setup

## Problem

The previous setup asked users to find and type the Chatwoot account ID and Agent Bot ID, and used one API-token field for actions that need different credentials. This made the 400 error hard to diagnose and could misidentify the sender of public replies.

## Roles and behavior

- Tenant admins configure Chatwoot in the Assistant channel screen.
- A Chatwoot user access token discovers accessible accounts through `GET /api/v1/profile` and is used to list inboxes, read conversations, and create private notes.
- If the token can access one account, VeriBot selects it automatically. If it can access several, the admin chooses one before inboxes load. Only installations that do not expose account discovery show a manual numeric account ID field.
- VeriBot loads inboxes for the chosen account and reads the Agent Bot assigned to each inbox. It displays the bot name and stores its ID without asking the admin to type the ID. Selected inboxes must all use the same bot because one workspace stores one Agent Bot access token.
- A separate Agent Bot access token sends public replies as the Agent Bot. The Chatwoot user token remains server-side for account reads and private notes. Public replies use the Agent Bot token when the connection is in `agent_bot` callback mode.
- The Agent Bot's generated webhook secret verifies incoming callbacks. The admin copies VeriBot's tenant-specific callback URL to the Agent Bot outgoing URL and assigns that bot to selected inboxes. Use one inbound sender for `message_created`; do not also configure an account webhook for that same event.
- Small, keyboard-operable `?` help controls next to the credentials explain where each token or secret is found and what it does. Secret values remain masked in the form and encrypted at rest; setup responses expose only whether credentials exist.
- Discovery is read-only. It does not assign bots, edit inboxes, create webhooks, or activate the assistant.
- The server stores the selected account and bot IDs after verifying them through Chatwoot. Account and inbox IDs are checked again at save time, and stale selections are rejected. Changing accounts clears previous inbox selections.
- Setup errors stay visible while the page is scrolled and can be dismissed.

## Existing connection migration

- Existing account-webhook connections continue on their legacy configuration until an admin saves the new Agent Bot setup. The worker keeps the existing sender behavior for records without `callbackMode: "agent_bot"`.
- The portal identifies this migration and requires the admin to supply the Agent Bot token and bot webhook secret when upgrading. For a safe change: pause the assistant, save the new credentials and inbox selection, set the Agent Bot outgoing URL to VeriBot's callback, remove the old account webhook, then reactivate.
- Existing encrypted `apiToken` values are treated as Chatwoot user tokens for account reads and notes. New saves retain the same value under `userApiToken` while preserving `apiToken` for worker compatibility.

## Failures and safety

- Distinguish unreachable hosts, invalid user tokens, insufficient account access, no available accounts, malformed responses, unsupported profile-based discovery, and upstream failures with corrective messages. Never include upstream response bodies or credentials in errors.
- Reject redirects so Chatwoot credentials cannot be forwarded to a different host. Require HTTPS in production and reject URLs containing embedded credentials, query strings, or fragments.
- A 401 while discovering accounts or inboxes tells the user that the Agent Bot token cannot be used for those reads. A 403 explains that the Chatwoot user needs account access.
- Keep tenant scope, account scope, signed raw-body webhook verification, delivery deduplication, connection revision, selected inbox, and human-takeover checks intact.
- In Agent Bot callback mode, fail closed if the Agent Bot token is missing; do not silently use the user token for a public reply.
- Do not treat a successful discovery as proof that the entered Agent Bot token belongs to the discovered bot. The portal explains that the same assigned bot's token is required; a real test reply is still required before production use.
- The worker verifies that this configured bot owns each conversation before generating and immediately before sending. Human ownership, a different bot, an unassigned conversation, and an unverifiable response all prevent a public reply. Older Chatwoot responses without an identifiable assignee type must be upgraded or corrected before the worker will answer.

## Implementation

- Added typed Chatwoot client methods for profile account discovery, account-scoped inbox discovery, and assigned Agent Bot lookup.
- Updated tenant setup API to auto-select a single account, support explicit multi-account selection, and only offer manual account ID entry when profile discovery is unsupported.
- Updated connection saves to derive account and bot IDs, require one bot across selected inboxes, encrypt user/bot credentials and the bot webhook secret, and preserve the existing encrypted user token for legacy worker reads.
- Updated the Chatwoot worker to send new-mode public replies using the assigned Agent Bot token, while keeping the pre-existing sender path for legacy connections until they are migrated. Legacy account-webhook secrets are never reused as Agent Bot secrets.
- Updated the portal to use separate credential fields, accessible help disclosures, account/inbox/bot status, actionable errors, callback instructions, and an explicit legacy migration note.
- Fixed the Chatwoot adapter to read the `agent_bot` response wrapper returned by the pilot instance, and made the channel activation control use the saved connection instead of requiring the inbox list to be reloaded after a save.
- Excluded host build caches, dependencies, local secrets, and unrelated deployments from the Docker build context. Keep TypeScript incremental metadata in the output directory and fail the image build if the API or worker entry file is missing.
- Updated the README and channel redesign spec so deployment instructions use the Agent Bot callback instead of an account webhook.

## Acceptance criteria

- [x] A user token discovers accounts, automatically selects one, and offers a selector for multiple accounts.
- [x] A manual account ID is shown only when profile account discovery is unsupported.
- [x] Inbox choices and assigned bots are loaded for the selected account; the portal displays bots and clears stale selections after an account change.
- [x] The user token and Agent Bot token have separate fields and accessible help describing where to get each one.
- [x] The webhook secret help identifies the Agent Bot secret, and setup explains to use only one callback sender for `message_created`.
- [x] Saving does not expose tokens, secrets, or upstream error bodies.
- [x] New-mode public replies authenticate with the Agent Bot token; legacy connections keep their prior worker path until upgraded.
- [x] Discovery does not modify the Chatwoot account.
- [x] The pilot Chatwoot instance returns the expected profile, inbox, and assigned Agent Bot shapes to an authorized user API request.
- [ ] The VeriBot portal discovers the pilot account, inbox, and Agent Bot using credentials entered in the updated form.
- [ ] A signed Agent Bot callback produces one grounded reply as the assigned bot; a duplicate callback produces no second reply.
- [ ] Verify a full legacy-to-Agent-Bot migration and human takeover against the pilot Chatwoot account.

## Verification

Completed locally:

- `npm test`: passed, 9 suites and 41 tests. Loopback access was enabled for the existing HTTP integration suite.
- `npm run lint`: passed.
- `npm run build`: API and web builds passed. Vite reported the existing large Swagger UI chunk warning.
- `dprint check` for all changed code and documentation: passed. The repository-wide `npm run format:check` still reports 15 unchanged files that do not match dprint formatting.
- `git diff --check`: passed.
- Docker images were rebuilt, the API and worker started, the API health endpoint returned 200, and the web proxy reached the authenticated API endpoint.
- The public portal rendered the updated setup form. The user-token help control opened, and submitting discovery without a user token showed a visible, dismissible error. Desktop and mobile accessibility review remains incomplete.
- On the pilot Chatwoot instance, read-only user API requests for the profile, test inboxes, and inbox bot each returned 200. The `Veribot` Agent Bot was assigned to the Telegram test inbox, its callback matches this workspace, and no account webhook targets the same callback. The assignment was confirmed after reloading Chatwoot.

Automated coverage exercises account discovery, unsupported-discovery fallback, single and multiple account selection, inbox and bot lookup including the pilot response wrapper, unassigned inboxes, redirect rejection, HTTP error mapping, invalid user-token guidance, Agent Bot versus legacy reply credentials, and the requirement for a new Agent Bot webhook secret when migrating.

Live verification requires the pilot Chatwoot credentials and test inbox. Do not mark the remaining live criteria complete from a successful local build alone.

## Status

Implemented and running in the development containers. A subsequent pilot message reached VeriBot and its reply was accepted by Chatwoot. The remaining portal credential, reply identity, duplicate delivery, human takeover, and legacy migration checks are recorded above.
