# VeriBot pilot

## Problem
Chatwoot teams need grounded replies, CRM follow-up, and useful summaries without sharing credentials or data across customer accounts.

## Roles and behavior
- Platform admins activate tenants, set monthly token and audio budgets, and inspect usage and integration errors.
- Tenant admins connect Chatwoot, OpenAI, and HubSpot, select inboxes, maintain knowledge sources, and enable CRM actions.
- The assistant answers from tenant-approved material, remembers a contact across that tenant's conversations, and hands uncertain cases to humans.
- A qualified quote or sales request creates one HubSpot deal after a safe contact match. Quiet conversations receive a private Chatwoot note and, when linked, a HubSpot note.

## Failures and safety
- Verify Chatwoot webhook HMAC signatures over the raw request body and reject stale deliveries.
- Idempotently process webhook deliveries and CRM actions. Check bot ownership before sending a response.
- Ask for an email during a sales request if identity is unavailable. Send ambiguous identity matches to human review.
- Encrypt provider credentials, enforce tenant boundaries in SQL, and avoid logging secret values or full transcripts.
- Pause AI work on disabled tenants or exhausted budgets and make the condition visible to admins.

## Acceptance criteria
- [ ] Two tenants have isolated settings, credentials, knowledge, usage, and contact memory.
- [ ] A valid Chatwoot customer message can produce a grounded reply and an unsupported request can be handed to a human.
- [ ] A qualifying request creates one associated HubSpot deal and a quiet conversation creates one private summary note.
- [ ] Admins can disable a tenant and set request and monthly budgets.
- [ ] Portal settings and integration status work at desktop and mobile sizes with keyboard access.

## Verification
Run API tests for signature validation, deduplication, tenant isolation, budget enforcement, CRM idempotency, and inactivity timer resets. Build both apps. Manually exercise two test tenants and Chatwoot/HubSpot sandboxes.
