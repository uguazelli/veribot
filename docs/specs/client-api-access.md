# Client API access and Swagger

**Status:** Implemented in the current workspace; pilot acceptance remains pending.

## Problem

Tenant teams need a stable way to connect their own services to VeriBot. A tenant administrator should be able to discover the supported operations, issue a credential for one integration, and make a first request from Swagger or their own server.

## Roles and behavior

- A signed-in tenant administrator opens **Developer API** in the tenant portal. The page shows the API base URL, Swagger reference, downloadable OpenAPI JSON, a copyable request with a placeholder key, and a list of the tenant's API keys.
- The administrator creates a named key for an integration, selects one or more permissions, and copies the full key from the creation result. The list shows the key name, short identifier, permissions, creation and expiration dates, last successful use, and status. Active, expired, and revoked keys are distinguishable. The full key is displayed once.
- The administrator can revoke a key. To rotate without downtime, create a replacement, switch the integration to it, verify a request succeeds, then revoke the old key. Key permissions are fixed at creation. Proposed pilot default: keys expire after 90 days.
- A client service sends its key in the `X-API-Key` header over HTTPS. Use one key per integration so permissions, usage, and revocation can be managed independently.
- Tenant administrators can read the docs, list keys, and revoke keys while their tenant is paused. A paused tenant cannot issue new keys or use the client API. Resuming the tenant restores access for keys that are still valid. Platform administrators keep their existing tenant pause and resume controls.

## First API contract

Start with two read operations that reuse existing VeriBot data. Publish these under a dedicated versioned prefix and use response DTOs that expose only the listed fields.

| Client operation | Required permission | Success response |
| --- | --- | --- |
| `GET /api/client/v1/usage` | `usage:read` | Current UTC calendar month start and end, token count, and audio seconds. Represent both counters as decimal strings to preserve database precision. |
| `GET /api/client/v1/inboxes` | `inboxes:read` | Selected inboxes with VeriBot inbox ID, name, channel, and enabled state. Order by name, then ID. |

Swagger documents each permission, request and response shape, example, error, and stable operation ID. Examples use fictional data. The v1 contract covers these read operations. Assistant invocation, conversation or contact exports, knowledge writes, CRM actions, and service accounts with OAuth are candidates for separate specs.

### Portal interface

| Portal route | Access and behavior |
| --- | --- |
| `GET /api/developer/openapi.json` | Tenant admin session. Returns the client contract for in-page Swagger and download. |
| `GET /api/developer/keys` | Tenant admin session. Lists metadata for the session's tenant. |
| `POST /api/developer/keys` | Tenant admin session for an active tenant. Accepts a name and a nonempty set of supported permissions. Returns the full key and its metadata once. |
| `DELETE /api/developer/keys/:id` | Tenant admin session. Revokes a key in the session's tenant. Repeat revocation returns `204`. An absent or other tenant's key returns `404`. |

Generate OpenAPI from the dedicated NestJS client API module with route scanning limited to that module. Serve the document through the authenticated portal controller and render it inside **Developer API**. Verify the document lists only the versioned client routes. Existing portal, key management, admin, login, and webhook routes remain outside the client contract and keep their own authentication. [NestJS OpenAPI documentation](https://docs.nestjs.com/openapi/other-features)

Swagger uses an OpenAPI `apiKey` scheme for `X-API-Key`. **Try it out** calls the same endpoints as client services. The administrator enters a key explicitly. Keep it only in memory, clear it on sign-out or when leaving the page, and keep Swagger authorization persistence off. The portal's session authenticates the document fetch. Use a trusted same-origin API URL for Swagger requests so the key stays on the VeriBot origin. [OpenAPI authentication](https://swagger.io/docs/specification/v3_0/authentication/) · [Swagger UI configuration](https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/)

## Failures and safety

- Create keys with a cryptographically random secret of at least 32 bytes. A versioned credential can include a tenant ID and key ID as lookup hints. Treat both as untrusted until the stored verifier matches. Store only a one-way digest of the credential, compare in constant time, and derive the authenticated tenant and permissions from the verified record. Never let a URL, query parameter, or separate header select a tenant for an authenticated operation.
- Keep key records under PostgreSQL row level security. Limit the initial lookup to the indicated tenant and key. After verification, use the authenticated tenant in explicit SQL filters and the existing tenant transaction helper for every client operation. Do not reuse the portal's privileged user lookup for API keys.
- Use a dedicated API key guard for the versioned client routes. Portal JWTs and provider tokens cannot authenticate client calls, and client keys cannot authenticate portal or platform operations.
- Return `401` with the same error for missing, malformed, unknown, expired, or revoked credentials. Return `403` when a verified key lacks the required permission or the tenant is paused. Return `429` with `Retry-After` when rate limited. Use a consistent error body with code, message, and request ID. Hide internal database and integration errors.
- Rate limit verification attempts by source IP and authenticated calls by key and tenant. Use shared atomic counters across API instances and clean up expired counters. Proposed pilot limits: 60 authenticated requests per minute per key and 240 per tenant, configurable at deployment. Apply a separate configurable limit before key verification.
- Persist key creation and revocation events with actor, tenant, key ID, and timestamp. Track last successful use and avoid storing or logging the full key, its verifier, or request headers containing credentials. Mark the create response as non-cacheable. After a revocation or tenant pause commits, subsequent requests must see the new state across API instances.

## Implementation handoff

1. Add a versioned PostgreSQL migration in `infra/migrations` for keys and their audit records. Ensure the migration runs for existing databases as well as fresh installations. The current database startup explicitly loads `001_initial.sql` only.
2. Put the key lifecycle and authentication in `apps/api/src/features/api-keys`. Put the versioned client controllers, DTOs, and OpenAPI generation in `apps/api/src/features/client-api`. Reuse existing usage and inbox queries via tenant-scoped services. Keep client response mapping in the client API feature.
3. Add the tenant navigation entry and screen in `apps/web/src/features/developer-api`. Use the shared authenticated request client for portal reads and writes and Swagger's API key configuration for client requests. Verify the existing `/api/` proxies work for both paths in Vite and Nginx.

## Acceptance criteria

- [ ] A tenant admin can create a scoped key, copy it once, and successfully call an authorized operation from Swagger and from an external HTTP client. The key list and subsequent management responses contain metadata only.
- [ ] The screen and OpenAPI download require a tenant admin session. The document contains exactly the two supported v1 operations with auth, scope, examples, and response schemas.
- [ ] Keys from two different tenants return only their own data. A tenant admin cannot list or revoke another tenant's keys. Supplying a different tenant selector does not change the data served.
- [ ] An invalid, expired, or revoked key returns `401`. A key without the required permission and a valid key for a paused tenant each return `403`. Rate limited requests return `429` with a retry delay.
- [ ] A replacement key works before the old key is revoked. Revocation blocks subsequent calls across API instances. Resuming a tenant restores access only to keys still valid.
- [ ] The screen works with keyboard navigation and on mobile. Signing out or reloading clears any key entered into Swagger. Credentials are absent from persisted browser storage, logs, and OpenAPI examples.

## Verification

- Add API integration coverage for the two tenant boundary, key lifecycle, JWT and API key separation, scope checks, rate limits, and tenant pause. Check the generated OpenAPI path list and verify responses conform to its schemas.
- Verify the migration against a fresh database and an existing installation. Exercise key rotation and pause against two API instances sharing PostgreSQL.
- Manually walk through creation, Swagger authorization, a request from outside the portal, download, rotation, and revocation. Inspect browser storage and application logs for credential leaks using a test key.
- Run `npm run lint`, `npm run format:check`, `npm run build`, and the relevant API integration tests from the project root.

### Local implementation verification

- Implemented the versioned client API, tenant-scoped key management, migration, API key authentication, shared PostgreSQL rate limits, authenticated OpenAPI document, and tenant Developer API page.
- Verified a fresh PostgreSQL migration, API startup and health, two-tenant route isolation, scope and paused-tenant errors, rate-limit response headers, key digest and revocation behavior, and an OpenAPI document containing only the two client routes.
- Exercised key creation, direct HTTP requests, download, revocation, mobile layout at 390 px, and keyboard focus in a disposable local tenant. The API key was absent from browser storage; disposable preview data was removed after verification.
- `npm run lint`, `npm run build`, and the API integration tests passed. Targeted dprint checks passed for changed TypeScript files; the repository-wide format check still reports unrelated pre-existing formatting issues.
- Before pilot use, verify an existing-installation migration, HTTPS access from an external client, the complete Swagger authorization flow, and revocation/pause across two API instances sharing PostgreSQL.
