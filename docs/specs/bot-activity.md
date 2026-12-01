# Bot Activity

## Problem

Workspace owners need to see what happened to an assistant request, what the AI generated, and why a reply or Chatwoot setup failed. The existing worker does not check whether Chatwoot accepted a public reply.

## Roles and behavior

- Tenant admins can inspect activity for their own workspace. Platform admins select a workspace and can inspect the same activity and reply text. Each platform-admin detail access is audited.
- A Bot Activity page lists the last 24 hours by default, with filters for date, channel, status, and conversation or request ID. Results are paginated in groups of 50 and can be refreshed manually. The list refreshes every 10 seconds while the page is visible; the detail has a separate refresh button.
- A detail view shows an ordered timeline for Chatwoot and Direct API replies, including receipt, processing, AI outcome, and delivery outcome. It displays the generated reply and an explanation when processing stops because the assistant is paused, an inbox is disabled, a human takes over, the quota is exhausted, or knowledge is missing.
- A successful Chatwoot response is labeled “Accepted by Chatwoot.” A rejected response shows a safe failure message; a network interruption after sending is “Delivery unconfirmed.” Direct API replies are labeled “Returned by API,” including whether a result was served from cache.
- Chatwoot discovery and save failures appear with actionable, sanitized information. Background summaries, HubSpot actions, and knowledge indexing are outside this first screen.

## Interfaces and data

- Provide authenticated tenant list and detail endpoints at `/api/bot-activity` and `/api/bot-activity/:id`, plus platform-admin endpoints under `/api/admin/tenants/:tenantId/bot-activity`. List responses contain metadata; reply text is returned only in details.
- Persist tenant-scoped activity and timeline events in PostgreSQL with row-level security and explicit tenant filters. Correlate Chatwoot events with verified webhooks and queued jobs, and Direct API activity with the existing request ID.
- Record retries under the original Chatwoot activity, without allowing a late queued or processing update to replace a completed outcome. Verified message deliveries use tenant, account, conversation, and message IDs for deduplication. Webhook storage and job insertion share a transaction so a failed enqueue can be retried.
- Store only allowlisted diagnostics and generated reply text, masking recognizable credentials. Do not store raw incoming messages, prompts, provider bodies, or stack traces in activity records.
- Retain activity for up to 30 days, capped by the workspace retention setting. Cleanup runs with the existing retention job, and tenant purge removes related activity and audit records. Activity recording starts after rollout.
- A failed activity write must not stop a reply. A platform-admin detail request must record the actor, workspace, activity ID, and time before returning reply text.

## Failures and safety

- Keep tenant isolation and existing webhook signature, quota, and deduplication checks in place. Never expose credentials in activity, API errors, or logs.
- Before reserving AI tokens or generating a reply, and again immediately before sending, read the conversation from the configured Chatwoot account. Only proceed when `meta.assignee_type` is `AgentBot` and the assignee ID matches this workspace's configured bot. Check the account, conversation, and inbox identity in the response.
- A human-owned, unassigned, or differently assigned conversation is skipped. An unreachable Chatwoot instance, invalid credentials, incomplete bot identity, or unsupported ownership response fails closed with a sanitized explanation in Bot activity. Ownership checks have a timeout and do not follow redirects.
- Recheck the workspace, channel, connection revision, and inbox before generation and before delivery. Account for tokens already used when ownership or configuration changes during generation. A later customer message can be processed once the configured bot owns the conversation again.
- Pass the full reserved per-request token budget to the shared Chatwoot and Direct API reply generator. Allow for embedding and prompt tokens within that budget, while independently limiting generated output to 700 tokens.
- The pre-send check narrows the takeover race but cannot make the Chatwoot ownership read and message send atomic. The worker cannot guarantee that a takeover occurring between those two requests prevents a reply.
- Check Chatwoot's HTTP response before recording acceptance. Do not claim success when delivery is rejected or uncertain.
- Show loading, empty, failure, and expired-record states. The page must work with keyboard navigation and on small screens.

## Acceptance criteria

- [x] Tenant admins can filter and inspect only their own workspace activity.
- [x] Platform admins can select a workspace and inspect activity; opening details creates an audit record.
- [x] Chatwoot and Direct API timelines distinguish generation, delivery, cache hits, failures, and handoffs.
- [x] Duplicate verified webhook deliveries for the same message do not enqueue a second reply run.
- [x] Activity and audit data expire and are removed with tenant purge.
- [x] Activity write failures do not throw into assistant processing.
- [x] Raw provider responses are excluded; common credential formats are masked in stored replies.
- [x] The portal was reviewed at desktop and mobile widths with keyboard access.
- [x] A human, unassigned conversation, different bot, or failed ownership check prevents AI generation and sending; a takeover during generation prevents sending and records actual token usage.
- [x] Conversation identity and tenant, channel, connection, and inbox settings are rechecked before delivery.
- [x] A prompt larger than 700 tokens can use a larger configured request budget; a genuinely insufficient budget requests human help.
- [ ] Test the complete bot-owned, human takeover, and bot-resumption flow using new messages in the pilot inbox.

## Verification

Verified with API tests and a disposable PostgreSQL instance, including a non-superuser RLS role, two tenants, platform detail auditing, retention and cascade deletion, common-secret redaction, cached Direct API replies, quota and handoff stops, human takeover, Chatwoot acceptance/rejection/uncertain sends, and repeated verified webhooks. A full isolated API and worker test checked the migrations, a signed webhook, duplicate delivery, and a simulated queue-insert failure followed by a successful retry. Both Docker images built under separate test tags. The portal was inspected using fictitious data at 1440 and 390 pixels, including keyboard focus.

The repository-wide `format:check` still reports 15 pre-existing unformatted files outside this change. Changed TypeScript files were formatted separately. The original Bot Activity verification used simulated providers; subsequent pilot verification is described below.

The ownership update was verified with worker and adapter tests covering the installed Chatwoot response shape, human and bot assignment changes during generation, unavailable and malformed responses, configured bot identity, legacy credentials, token accounting, delivery failures, and workspace or inbox changes. A read-only request to the pilot test conversation confirmed its account, conversation, inbox, and configured Agent Bot match the response shape. A live takeover and new customer-message cycle has not yet been verified.

A pilot test message passed the ownership check but exposed an existing 700-token request-budget cap. The worker and Direct API now pass the complete reserved budget to the generator, and automated tests cover large prompts, the 700-token output limit, and insufficient budgets. A subsequent Telegram test message produced a reply accepted by Chatwoot; delivery to the customer device was not independently verified.

The complete API suite passed 96 tests, including the optional database tests against a disposable PostgreSQL instance. Lint and the API and web builds passed. The changed TypeScript files passed their targeted format check.

Activity writes are best effort, so an outage of the activity database can leave gaps. Credential masking recognizes common patterns and cannot guarantee detection of every secret. A successful Chatwoot HTTP response means acceptance by Chatwoot, not delivery to the end customer. A crash after Chatwoot accepts a message and before the worker completes can still leave delivery uncertain; exactly-once delivery is not guaranteed.

The default Compose database user is a PostgreSQL superuser and bypasses row-level security. Queries explicitly filter tenant IDs and RLS was verified using an unprivileged test role, but deployment must use non-superuser, non-`BYPASSRLS` application and worker roles for RLS to act as an additional boundary.

## Status

Implemented. The ownership and token-budget fixes are running in the development API and worker. A live human-takeover cycle and production database-role hardening remain open.
