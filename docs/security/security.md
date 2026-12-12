# Security

## Authentication and workspaces (Phase 2)

Passwords use Argon2id (19 MiB, two iterations, one lane). The API validates shared Zod schemas, normalizes email addresses, checks a short common-password list, and verifies an Argon2 dummy hash for unknown accounts.

Access tokens are HS256 JWTs with a 15-minute lifetime, a fixed issuer and audience, and user/session claims. They stay in browser memory. Workspace roles are read from MySQL on each request, so removing a member or changing a role takes effect on the next request.

Refresh tokens have 256 bits of randomness. Only SHA-256 hashes are stored. Every login starts a family; rotation atomically claims the current token and issues its successor in a transaction. Reuse revokes the entire family and records `auth.token_reuse_detected`. Logout revokes the family; logout on all devices and password reset revoke all families. Changing a password preserves the current family and revokes the others.

Revocation prevents refresh immediately. Already-issued access tokens remain valid until their 15-minute expiry; they do not bypass current workspace membership checks. Immediate access-token revocation is not implemented.

The `ff_refresh` cookie is HttpOnly, SameSite=Strict, scoped to `/api/v1/auth`, and Secure in production. Refresh and logout require the exact configured application Origin, including rejecting missing or null origins. The development proxy keeps browser API requests on the web application's origin. Production requires HTTPS.

The browser shares one refresh operation between concurrent requests, retries expired-token requests once, and uses Web Locks to serialize rotation across tabs when available. Without Web Locks, concurrent refreshes from different tabs can trigger reuse detection and require signing in again. No tokens are stored in localStorage; it stores only the selected workspace ID and theme.

## Verification, reset and invitations

Verification links expire after 24 hours, reset links after one hour, and invitations after seven days. Only token hashes are stored. Claims use conditional database updates so links can be consumed once. Resending a verification or reset link invalidates older unused links of that kind.

Password reset responses do not reveal whether an account exists. Redis enforces route limits and per-email verification/reset limits. SMTP failures are logged without email content; the request can succeed even when email delivery fails. Verification and reset can be requested again. An undelivered invitation can be revoked and replaced.

Invitations require the signed-in account's email to match. An invitation grants only Admin, Editor or Viewer; ownership has its own transfer operation. Acceptance rechecks expiration when claiming the invitation.

## Workspace boundary

Every workspace route passes through the global JWT guard and membership guard. Outsiders get 404, including on member and invitation subroutes. Members lacking the required permission get 403. Resource lookups include the workspace ID. Owners cannot leave until they transfer ownership; personal workspaces cannot be deleted. A conditional ownership claim prevents two concurrent transfers from leaving two Owners.

Role permissions live in `packages/shared-types/src/permissions.ts` so API and UI use the same map. Owners can manage Admins; Admins can manage only Editors and Viewers and cannot assign Admin. The API remains authoritative even when a previously rendered UI has stale role information.

Security-relevant actions write audit records. Where passed a Prisma transaction, the audit write participates in that transaction. Outside transactions, audit write failures are logged rather than failing the action.

## Verification

Run `pnpm test` for schema, permission, JWT, password, cookie-origin, browser session and component tests.

Run `pnpm test:integration` for endpoint tests against MySQL and Redis. This command applies migrations to the dedicated `flowforge_test` database, or an explicit `TEST_DATABASE_URL` ending in `_test`. It creates uniquely named accounts, cleans up their records, and uses an isolated Redis throttle prefix. SMTP is captured in this suite so email links can be exercised without requiring Mailpit.

The endpoint suite covers account creation, personal workspaces, duplicate emails, verification, login errors, cookie rotation and reuse, CSRF Origin checks, logout, profile/password updates, resets, workspace CRUD, every cross-workspace route, role restrictions, invitations, ownership transfer and Redis throttling.

## Later phases

SSRF defenses, safe expressions, credential encryption/redaction, demo quotas and retention are tracked in the roadmap for their corresponding implementation phases.
