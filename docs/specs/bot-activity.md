# Bot Activity

## Problem

Workspace owners need to see what happened to an assistant request, what the AI generated, and why a reply or Chatwoot setup failed. The existing worker does not check whether Chatwoot accepted a public reply.

## Roles and behavior

- Tenant admins can inspect activity for their own workspace. Platform admins select a workspace and can inspect the same activity and reply text. Each platform-admin detail access is audited.
- A Bot Activity page lists the last 24 hours by default, with filters for date, channel, status, and conversation or request ID. Results are paginated in groups of 50 and can be refreshed manually. The newest results refresh every 10 seconds while the page is visible.
- A detail view shows an ordered timeline for Chatwoot and Direct API replies, including receipt, processing, AI outcome, and delivery outcome. It displays the generated reply and an explanation when processing stops because the assistant is paused, an inbox is disabled, a human takes over, the quota is exhausted, or knowledge is missing.
- A successful Chatwoot response is labeled “Accepted by Chatwoot.” A rejected response shows a safe failure message; a network interruption after sending is “Delivery unconfirmed.” Direct API replies are labeled “Returned by API,” including whether a result was served from cache.
- Chatwoot discovery and save failures appear with actionable, sanitized information. Background summaries, HubSpot actions, and knowledge indexing are outside this first screen.

## Interfaces and data

- Provide authenticated tenant list and detail endpoints at `/api/bot-activity` and `/api/bot-activity/:id`, plus platform-admin endpoints under `/api/admin/tenants/:tenantId/bot-activity`. List responses contain metadata; reply text is returned only in details.
- Persist tenant-scoped activity and timeline events in PostgreSQL with row-level security and explicit tenant filters. Correlate Chatwoot events with verified webhooks and queued jobs, and Direct API activity with the existing request ID.
- Record retries under the original Chatwoot activity, without allowing a late queued or processing update to replace a completed outcome. Duplicate webhook deliveries must not produce duplicate reply runs.
- Store only allowlisted diagnostics and generated reply text, masking recognizable credentials. Do not store raw incoming messages, prompts, provider bodies, or stack traces in activity records.
- Retain activity for up to 30 days, capped by the workspace retention setting. Cleanup runs with the existing retention job, and tenant purge removes related activity and audit records. Activity recording starts after rollout.
- A failed activity write must not stop a reply. A platform-admin detail request must record the actor, workspace, activity ID, and time before returning reply text.

## Failures and safety

- Keep tenant isolation and existing webhook signature, quota, deduplication, and human-takeover checks in place. Never expose credentials in activity, API errors, or logs.
- Check Chatwoot's HTTP response before recording acceptance. Do not claim success when delivery is rejected or uncertain.
- Show loading, empty, failure, and expired-record states. The page must work with keyboard navigation and on small screens.

## Acceptance criteria

- [ ] Tenant admins can filter and inspect only their own workspace activity.
- [ ] Platform admins can select a workspace and inspect activity; opening details creates an audit record.
- [ ] Chatwoot and Direct API timelines distinguish generation, delivery, cache hits, failures, and handoffs.
- [ ] Duplicate webhook deliveries do not create a second reply run.
- [ ] Activity and audit data expire and are removed with tenant purge.
- [ ] Logging failures do not prevent the assistant from handling a request.
- [ ] Credentials and raw provider responses are absent from activity output.
- [ ] The portal works at desktop and mobile widths with keyboard access.

## Verification

Run lint, builds, API tests, and targeted isolation, expiry, redaction, retry, and activity tests. Exercise a Chatwoot test inbox and Direct API fixture for successful, rejected, unconfirmed, cached, quota, and handoff outcomes. Review the page at desktop and mobile sizes and record actual results and remaining live checks below.

## Status

Implementation in progress on `feat/bot-activity`.
