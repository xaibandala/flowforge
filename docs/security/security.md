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

## Outbound HTTP and SSRF (Phase 7, risk R5)

Workflows choose the URLs that the HTTP Request node calls, so the worker must not become a way into the private network. Nodes get HTTP only through `NodeContext.http`; the worker's adapter is `NodeSafeHttpClient` (`apps/worker/src/adapters/safe-http`).

**For every hop, including each redirect:**

1. **Parse.** Only `http:` and `https:` URLs. The WHATWG URL parser normalizes decimal (`2130706433`), octal (`0177.0.0.1`), hex (`0x7f.1`) and short (`127.1`) IPv4 forms before any check, so they are checked as the address they mean.
2. **Name check.** `localhost` and `*.localhost` (with or without a trailing dot) are refused without DNS.
3. **Resolve and check.** The host is resolved to all of its addresses. If **any** address is not public, the request is refused (`SSRF_BLOCKED`, not retried).
4. **Pin.** The socket's DNS lookup is replaced by one that returns only the checked addresses, so an answer that changes between check and connect (DNS rebinding) cannot send the request elsewhere. TLS still verifies the certificate against the hostname.

**Refused addresses** (`isPublicAddress`): IPv4 `0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16` (cloud metadata), `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`. IPv6: `::`, `::1`, unique local `fc00::/7`, link-local `fe80::/10`, site-local `fec0::/10`, multicast, documentation `2001:db8::/32`, and anything outside global unicast `2000::/3`. IPv6 forms that embed IPv4 (mapped `::ffff:a.b.c.d`, compatible `::a.b.c.d`, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`) are judged by the embedded IPv4 address.

**Redirects** are followed by hand, at most 5, each through steps 1 to 4. When a redirect leaves the original origin, `Authorization`, `Cookie` and `X-API-Key` are dropped. 303, and 301/302 after a non-GET, become GET without a body.

**Limits.** 30 s per request including redirects and reading the body (a node can ask for less, never more), 10 MB response body (checked against `Content-Length` and while streaming), `Accept-Encoding: identity` so no compressed body can expand past the limit. Workflows cannot set `Host`, `Connection`, `Content-Length`, `Transfer-Encoding`, `Proxy-Authorization` and other framing headers.

**Errors** are `NodeError`s: `SSRF_BLOCKED`, `INVALID_URL`, `TOO_MANY_REDIRECTS`, `RESPONSE_TOO_LARGE` (not retried); `HTTP_TIMEOUT`, `NETWORK_ERROR` (retried if the node allows); `HTTP_ABORTED` on cancel. In the HTTP Request node, 5xx and 429 responses fail as retryable, other non-2xx responses fail at once.

**Tests** (`apps/worker/test/safe-http.test.ts`) use a local server and a fake resolver, with no outside network: every address form above, DNS names that resolve to private addresses (or to one private among public ones), redirects to private addresses in literal, IPv6-mapped and decimal form, time and size limits, cancellation, and credential stripping on cross-origin redirects. Only the tests relax the address policy, to allow the local server's `127.0.0.1`.

**Not covered yet:** an outbound proxy or egress firewall as a second layer (Phase 15 deployment), and per-workspace request quotas (Phase 13).

## Webhooks and stored secrets (Phase 9, risks R7 and R13)

- Webhook signing secrets are encrypted at rest with AES-256-GCM (`packages/server-common/src/secrets.ts`): random 96-bit IV, authentication tag checked on decrypt, stored as `v<version>.<iv>.<tag>.<ciphertext>` so the key can be rotated (see "Rotating the encryption key" below). The key is `ENCRYPTION_KEY` (32 bytes, base64). Production refuses to start without it; development and tests derive one from the JWT secret.
- Intake checks, in order: active endpoint, method, per-endpoint rate limit (120/minute), 1 MB body limit enforced while reading, 5-minute timestamp window, HMAC-SHA256 over `timestamp.rawBody` compared in constant time. Credentials and the signature header are removed from the stored trigger data.
- Unknown, inactive and archived endpoints all answer the same 404, so a URL's existence is not confirmed.
- Signing secrets are returned only to members with `workflows.publish`; rotation is audited (`webhook.secret_rotated`).

Details and signing examples: [webhooks.md](../features/webhooks.md).

## Credentials (Phase 12, risk R7)

**Storage.** Credential fields are validated by their type (`packages/nodes/src/definitions/credentials.ts`), serialized to JSON and encrypted with AES-256-GCM before they reach Prisma. Ciphertext, IV, tag and key version are stored in separate columns; a new IV is drawn for every write. Audit entries record field names, never values.

**Never returned.** No endpoint returns a stored value. C3 returns `fields: [{ name, isSet }]` and the workflows that use the credential; the edit form sends only the fields the user typed, so untouched values stay as stored. Validation errors carry field paths and messages, not the input.

**Use in runs.** Only the worker decrypts, and only for credentials of the execution's own workspace (`CREDENTIAL_NOT_FOUND` otherwise). On publish, every bound credential must exist in the workspace and match the slot's types.

**Redaction.** When a node resolves a credential, the worker registers every secret field, its URL-encoded and JSON-escaped forms, and for HTTP Basic the base64 `user:password`. `SecretRedactor` (`apps/worker/src/credentials/redactor.ts`) then replaces those strings with `[REDACTED]` in node output, variables and errors, execution errors, log rows and every Socket.IO event, before anything is stored or sent. Values shorter than 4 characters are not redacted, because replacing them would mangle ordinary text.

**SMTP.** The mailer resolves the host itself and refuses private and loopback addresses unless `CREDENTIAL_SMTP_ALLOW_PRIVATE=true` (set in `.env.example` for the local Mailpit; keep it false in production). TLS still verifies the original host name. Errors are mapped to fixed messages, so server replies that quote the login are not shown. C6 runs the SMTP check in the worker through the `credential-tests` queue and returns only `{ ok, message }`; HTTP credential types are reported as not testable.

### Rotating the encryption key

1. Move the current key to `ENCRYPTION_PREVIOUS_KEYS` as `<version>:<base64 key>` (comma-separated for several).
2. Set the new `ENCRYPTION_KEY` and raise `ENCRYPTION_KEY_VERSION`.
3. Restart the API and the worker. New writes use the new key; old rows still decrypt with the previous one.
4. Run `pnpm build` then `pnpm reencrypt`. It rewrites credentials and webhook signing secrets that are not on the current version, one row at a time and only if the row did not change meanwhile, so it can run while the app is up and can be repeated.
5. Once it reports nothing left to do, remove the old key from `ENCRYPTION_PREVIOUS_KEYS`.

## Other node inputs

- Transform Data refuses output paths containing `__proto__`, `prototype` or `constructor`, so mappings cannot pollute prototypes.
- The Webhook Trigger removes `Authorization`, `Cookie`, `Set-Cookie`, `Proxy-Authorization`, `X-API-Key` and the FlowForge signature header from its output.

## Demo mode (Phase 13, risk R19)

`DEMO_MODE=true` is for the public demo:

- **HTTP Request** may only call hosts in `DEMO_HTTP_ALLOWLIST` and their subdomains, checked on every redirect hop (`HOST_NOT_ALLOWED`), on top of the SSRF address policy.
- **Send Email** always delivers to the Mailpit sandbox (`DEMO_SMTP_HOST`/`DEMO_SMTP_PORT`, default `SMTP_HOST`/`SMTP_PORT`), whatever the credential says, so workflows in the demo cannot send real mail even when account mail uses a real provider.
- **Quota:** a workspace may start `DEMO_EXECUTIONS_PER_DAY` executions in 24 hours. Manual runs, test runs, retries and webhooks get 429 `EXECUTION_QUOTA_EXCEEDED`; a schedule occurrence over the quota is skipped.

## Account lockout and retention (Phase 13)

- **Lockout (R15).** After 10 wrong passwords for an email within 15 minutes, sign-in for that email is refused for 15 minutes with 429 `ACCOUNT_LOCKED` (audited as `auth.locked`). Unknown emails are counted the same way, so a lock reveals nothing; Redis keys hold a hash of the email. A successful sign-in clears the count, and a password reset lifts the lock. The per-IP route limit still applies.
- **Retention (R9).** Every night at 03:00 UTC the worker deletes finished executions older than `EXECUTION_RETENTION_DAYS` (default 30, 0 keeps them) with their node runs and logs, and tokens that expired more than a day ago. It deletes 500 rows per statement through the `(status, created_at)` index and never touches queued, running or waiting executions.
- **Logs (R7).** Besides the paths already listed in `packages/server-common/src/logger.ts`, request headers `Proxy-Authorization`, `X-API-Key` and the webhook signature, and any `authorization` or `ciphertext` key, are written as `[Redacted]`. Request bodies are not logged.
- **Headers.** The API uses Helmet's defaults (CSP `default-src 'self'`, HSTS, `nosniff`, `frame-ancestors 'self'`, no `X-Powered-By`) and CORS limited to `APP_URL` with credentials. Headers for the web app's static files come with the Caddy setup in Phase 15.
- **Dependencies.** CI runs `pnpm audit --audit-level high`. Two vulnerable transitive versions are overridden in `pnpm-workspace.yaml`; two moderate findings remain in `@swc/cli`'s `minimatch` 9, a build-time tool that never sees user input (accepted).

## Risk status (R1–R20)

Risks are defined in [requirements-analysis.md](../architecture/requirements-analysis.md) §2.

| Risk                                | Status                       | Mitigation and test                                                                                                                                                                                                           |
| ----------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1 Scope                            | Mitigated                    | Strict MVP (mvp-scope.md), delivered in Phase 11 before extras                                                                                                                                                                |
| R2 Duplicate side effects           | Mitigated, one part accepted | Job ID = execution ID, conditional node claims, stored outputs reused (engine tests, worker integration). The optional idempotency header on HTTP Request is not built: a node interrupted mid-call may have run (documented) |
| R3 Engine semantics                 | Mitigated                    | Specified in execution-engine.md; golden fixtures, 90 % coverage gate on `workflow-core`                                                                                                                                      |
| R4 Waiting and resuming             | Mitigated                    | `WAITING` + `resumeAt` in MySQL, reconciliation every few minutes, Redis AOF (worker integration)                                                                                                                             |
| R5 SSRF                             | Mitigated                    | Resolve-check-pin, redirect re-checks, limits (`safe-http.test.ts`); SMTP hosts checked the same way                                                                                                                          |
| R6 Expressions                      | Mitigated                    | Own parser, blocked prototype paths, length, depth and size limits (expression tests with attack strings)                                                                                                                     |
| R7 Secret leakage                   | Mitigated                    | Encryption with key versions, worker-only decryption, redaction, log paths (credentials leak test)                                                                                                                            |
| R8 Cross-workspace access           | Mitigated                    | Membership guard on every workspace route, queries filtered by workspace (non-member 404 test, credential and realtime tests)                                                                                                 |
| R9 Database growth                  | Mitigated                    | 1 MB output cap, retention job, 1-minute minimum schedule interval (maintenance integration test)                                                                                                                             |
| R10 MySQL JSON limits               | Mitigated                    | JSON only for whole documents, filters on columns, size caps                                                                                                                                                                  |
| R11 Real-time across processes      | Mitigated                    | Redis emitter and adapter, snapshot + `seq` ordering (realtime integration, live-state tests)                                                                                                                                 |
| R12 Scheduler drift                 | Mitigated                    | Deterministic scheduler IDs, reconcile on startup and on changes, IANA zones and cron validation (schedules integration)                                                                                                      |
| R13 Webhook abuse                   | Mitigated                    | Per-endpoint rate limit, 1 MB body limit, HMAC with 5-minute window, Idempotency-Key, 202 after queueing (webhooks integration)                                                                                               |
| R14 Concurrent edits                | Mitigated                    | Draft revision, 409 on stale saves (workflow integration)                                                                                                                                                                     |
| R15 Tokens and CSRF                 | Mitigated                    | Rotation with reuse detection, httpOnly SameSite=Strict cookie, Origin check, route limits, account lockout (auth integration)                                                                                                |
| R16 Build tooling                   | Resolved                     | ADR-0005: ESM everywhere, Vitest                                                                                                                                                                                              |
| R17 Cancellation and timeouts       | Mitigated                    | `AbortSignal` per node, cancel channel, node and execution time limits (engine and worker tests)                                                                                                                              |
| R18 Retry semantics                 | Mitigated                    | Retry links to the original and reuses successful nodes (executions integration)                                                                                                                                              |
| R19 Demo abuse                      | Mitigated                    | `DEMO_MODE` allowlist, mail sandbox, daily quota (safe-http and maintenance tests)                                                                                                                                            |
| R20 Integration test infrastructure | Mitigated                    | MySQL and Redis service containers in CI, per-run queue prefixes and `_test` database                                                                                                                                         |

## Later phases

Safe expressions are described in [execution-engine.md](../engine/execution-engine.md) §4. Demo quotas and retention are tracked in the roadmap for their corresponding implementation phases.
