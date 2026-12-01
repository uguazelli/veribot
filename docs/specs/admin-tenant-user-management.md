# Platform admin tenant and user management

**Status:** Implemented on `feat/admin-tenant-user-management`; manual acceptance checks remain open.

## Problem

Platform admins can currently provision tenants and pause or resume them, but cannot maintain tenant identity or user access. Add a complete workspace and account lifecycle so VeriBot support can update tenant details, provision tenant admins, recover accounts, and retire workspaces safely.

## Roles and behavior

- A platform admin can list, search, and filter tenants by active, paused, or archived status; rename tenants; update existing usage limits; pause or resume assistant automation; archive and restore tenants; and permanently purge archived tenants.
- A platform admin can manage users within a selected tenant. Users have the existing `tenant_admin` role and full tenant portal access. A tenant can have multiple admins. A user remains assigned to one tenant.
- Admin-created users receive a one-time invitation link to set their own password. The platform admin copies the link and shares it privately. Links are shown once and are not sent by email.
- An admin can issue a replacement invitation, password reset link, or email change link. Invitation links expire after 48 hours. Password reset and email change links expire after one hour. Issuing a replacement invalidates earlier links for that user and purpose. VeriBot does not send email; the admin copies and shares each link privately.
- Email changes take effect only after the user redeems the link for the proposed address. The current email stays valid until confirmation. Normalize emails consistently and enforce uniqueness across the whole platform.
- Platform admins can suspend, reactivate, or remove a user. A user with a pending invitation can be removed or have the invitation canceled. The last verified, enabled tenant admin cannot be suspended or removed until another admin has accepted an invitation.
- Sign-in, invitations, password resets, and email changes work from the VeriBot portal. Public sign-in and link redemption are rate limited. Management actions remain restricted to authenticated platform admins.
- The platform admin can type the tenant name to confirm permanent purge. Archive and restore require explicit confirmation in the UI.

## Tenant lifecycle and data

- Archiving blocks tenant sign-in, tenant API keys, public conversation processing, and scheduled automation immediately. It invalidates pending account links and user sessions. Tenant data stays in PostgreSQL and the upload volume, subject to the tenant's existing retention policy.
- Restoring an archived tenant sets it to paused. A platform admin reviews its configuration and separately resumes automation.
- Purge is allowed only after archive. An idempotent background job removes tenant-owned database records and tenant uploads, and cancels pending VeriBot conversation, summary, and indexing jobs. Partial failures remain visible and can be retried. Archived tenants are checked again before public conversation side effects. **Current limitation:** canceled pg-boss job rows and their payloads are not hard-deleted by purge; they remain subject to pg-boss retention. Purge must not be described as erasing those queue records until that cleanup is implemented.
- Keep a minimal audit record for purge after tenant data is deleted. VeriBot purge does not delete records from Chatwoot or HubSpot, and does not erase database backups. State this clearly in the confirmation dialog.

## API and persistence

- Add platform-admin-only endpoints for tenant rename, archive, restore, purge request and status, user listing, invitation, invitation cancellation, suspension, reactivation, removal, resend/replacement link issuance, password reset link issuance, and email change link issuance.
- Add public authentication endpoints to redeem invitation, password reset, and email change tokens. Each token is cryptographically random, stored only as a hash, bound to a user and purpose, expires, and can succeed once. Redemption rechecks that user and tenant remain eligible.
- Extend the existing `password_tokens` model for all three link purposes and add the tenant lifecycle, user status, and audit fields needed for filtering and recovery. Keep tenant and user foreign keys, database constraints, migrations, and RLS behavior consistent with the existing schema.
- Add a revocable session version to users and include it in login tokens. Every authenticated request checks that version and that the user is verified, enabled, and attached to a non-archived tenant when applicable. Pausing automation does not block tenant administrators from signing in. Password reset, email change, suspension, user removal, archive, and restore revoke affected sessions.
- Return only non-secret account state from admin APIs. Never return password hashes, token hashes, redeemed links, or integration credentials. Include tenant ownership in every user mutation and audit entry.
- Record actor, tenant, target, action, and timestamp for tenant and user lifecycle changes. Do not include passwords, link tokens, or credentials in audit details or logs.

## Admin portal

- Extend Platform admin navigation with tenant search and status filters, a tenant detail view, and a tenant-scoped Users view.
- Provide labeled controls for tenant rename, limits, pause/resume, archive/restore, purge confirmation, user invitation, status changes, email change link issuance, and password reset link issuance.
- Display an issued link once with an explicit copy action and expiry time. Do not persist the clear link in browser storage or show it again after navigation.
- Show invitation, suspended, verified, archived, purge-in-progress, purge-failed, and purge-complete states with actionable errors. Keep dialogs keyboard accessible and layouts usable on mobile.

## Failures and safety

- Reject malformed or expired tokens, replayed tokens, duplicate emails, user IDs belonging to another tenant, and operations from non-platform-admin sessions.
- Handle concurrent last-admin suspension/removal transactionally so a tenant cannot lose all usable admins.
- Make archive and purge jobs idempotent. A failed upload or queue cleanup remains visible for retry and does not mark purge complete prematurely.
- Purge confirmation names the tenant and explains that VeriBot data and uploads will be removed, while external CRM records and backups are outside this action.
- Do not create a password for another user or display an existing password. Users choose passwords through expiring links.

## Acceptance criteria

- [ ] The feature branch is based on the latest `main` (not confirmed); this story is saved at the path above.
- [x] Platform admins can search tenants, rename them, manage existing limits, pause/resume automation, archive, restore paused, and request permanent purge.
- [x] Platform admins can invite tenant admins, replace or cancel pending invitations, issue password reset and email change links, suspend/reactivate users, and remove users.
- [x] Invitation, reset, and email-change links are purpose-bound, single-use, hashed in storage, and expire. End-to-end smoke checks covered invitation, reset replay rejection, and email change.
- [x] Normalized email uniqueness is enforced, and the current email stays valid until confirmation.
- [x] Management endpoints are platform-admin-only, user mutations include tenant scope, and last-active-admin suspension/removal is blocked.
- [x] Password reset, confirmed email change, suspension/reactivation, archive, and restore update session versions; archived tenant sessions are rejected.
- [ ] Restore and purge have not been exercised with real pending conversation/indexing jobs or uploads. Purge currently cancels queued work but does not hard-delete canceled pg-boss rows and payloads.
- [x] Lifecycle audit records are written without credentials or one-time links; admin screens show user, archive, and purge states.
- [ ] Public link flows and admin pages still need authenticated desktop/mobile and keyboard review. The public hostname now opens VeriBot without a separate Cloudflare Access sign-in.

## Verification

- Run the repository lint, formatting checks, API and web builds, and API tests. Apply the migration to an existing database and verify rollback-safe/idempotent migration behavior.
- Exercise two concurrently configured tenants with multiple users. Test role authorization, tenant mismatch, duplicate email races, last-admin races, and all link expiry/replay/replacement cases.
- Verify versioned sessions fail after password reset, confirmed email change, suspension, user removal, archive, and restore.
- Archive a tenant with pending Chatwoot, summary, and knowledge jobs. Confirm workers suppress side effects, restore remains paused, and queued jobs do not resume.
- Purge a test tenant with uploads, API keys, and queued jobs. Inject a cleanup failure, retry, and verify completion only after all VeriBot data is removed while a second tenant remains intact.
- Review desktop and mobile admin portal flows, keyboard traversal, focus indicators, link copying, typed purge confirmation, and visible error states.

## Implementation and verification record — 2026-11-30

Implemented on `feat/admin-tenant-user-management`:

- Tenant rename, token/audio limits, pause/resume, name search, and active/paused/archived filters.
- Archive blocks tenant sign-in and automation, invalidates sessions and account links, and restore returns the tenant paused.
- Purge requires archive and exact name confirmation, runs on the pg-boss `tenant-purge` queue, cancels queued VeriBot work, removes uploaded knowledge and tenant-owned rows, and retains a minimal purge audit event. Failed jobs expose an error and can be retried. External CRM data and backups are not touched. Canceled pg-boss history rows and payloads remain until normal retention removes them.
- Tenant admin invitations, replacement/cancel actions, password reset and email-change links. Links are hashed in storage, expire, are single-use, and are copied by the platform admin for secure sharing.
- User suspension/reactivation/removal, verified-email uniqueness, last-active-admin protection, session version checks, authentication rate limits, and audit events.

Verified: repository lint and API/web builds pass; 26 API tests pass; changed TypeScript files pass targeted dprint checks; migrations `004`–`006` applied to the local Compose database; API, worker, and portal containers start; local portal and API health both return HTTP 200. A temporary local workspace with two admins passed the end-to-end invitation, password reset replay rejection, email change, last-admin guard, session revocation, archive/restore, and background purge flow; the temporary workspace was removed.

Still requires manual acceptance with two concurrently configured tenants, purge while real conversation/indexing jobs and uploaded knowledge are queued, and a browser review of mobile and keyboard behavior. Repository-wide `npm run format:check` could not download the configured plugin during this review because the sandbox had no DNS/network access. On 2026-12-01, the public portal was changed to open without Cloudflare Access sign-in; its authenticated admin flows still need review.
