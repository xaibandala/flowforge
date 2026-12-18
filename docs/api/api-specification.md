# API Specification

Status: STEP 6 of the planning phase. REST over HTTPS, JSON, versioned under `/api/v1`. Request and response schemas are Zod schemas in `packages/shared-types`; the Swagger/OpenAPI document is generated from them at `/api/docs` (development only by default).

---

## 1. Conventions

### 1.1 Base paths

- `{v1}` = `/api/v1`
- `{ws}` = `/api/v1/workspaces/:workspaceId`

### 1.2 Authentication

| Mechanism                             | Used for                                                                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `Authorization: Bearer <accessToken>` | All authenticated endpoints. JWT, 15 min lifetime, kept in memory by the web app                                                 |
| `ff_refresh` cookie                   | Only sent to `{v1}/auth/refresh` and `{v1}/auth/logout` (cookie `Path=/api/v1/auth`). httpOnly, Secure, SameSite=Strict, 30 days |
| Origin check                          | `refresh` and `logout` reject requests whose `Origin` is not in the allowlist (CSRF, R15)                                        |
| HMAC signature                        | Webhook intake (section 3.9)                                                                                                     |

Access token claims: `sub` (user ID), `sid` (refresh family ID), `iat`, `exp`. Workspace role is **not** in the token; it is checked per request so role changes apply immediately.

### 1.3 Responses

```json
// Single resource
{ "data": { "id": "..." } }

// Offset-paginated list (workflows, credentials, members, invitations, tags, versions)
{ "data": [ ... ], "meta": { "page": 1, "pageSize": 20, "total": 134 } }

// Cursor-paginated list (executions, execution logs, audit logs: large and growing)
{ "data": [ ... ], "meta": { "nextCursor": "eyJ...", "hasMore": true } }
```

- Offset query: `page` (default 1), `pageSize` (default 20, max 100).
- Cursor query: `cursor`, `limit` (default 50, max 100). Cursors are opaque.
- Sorting: `sort=field:asc|desc` on documented fields only.
- Timestamps are ISO 8601 UTC strings. IDs are strings.

### 1.4 Errors

```json
{
  "error": {
    "code": "WORKFLOW_REVISION_CONFLICT",
    "message": "The workflow was changed by someone else.",
    "details": { "currentRevision": 14 },
    "requestId": "req_01J..."
  }
}
```

| HTTP | Code(s)                             | When                                                                                                      |
| ---- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`                  | Body, query or params fail the schema. `details.issues` lists field paths and messages                    |
| 401  | `UNAUTHENTICATED`, `TOKEN_EXPIRED`  | Missing or invalid access token                                                                           |
| 403  | `FORBIDDEN`, `EMAIL_NOT_VERIFIED`   | Authenticated but role too low, or action needs a verified email                                          |
| 404  | `NOT_FOUND`                         | Resource missing **or in a workspace the caller cannot access** (never 403, so IDs are not confirmed, R8) |
| 409  | `CONFLICT` and specific codes below | State conflict                                                                                            |
| 413  | `PAYLOAD_TOO_LARGE`                 | Body over limit                                                                                           |
| 422  | `WORKFLOW_INVALID`                  | Publish or activate fails graph validation; `details.issues` holds engine error codes                     |
| 429  | `RATE_LIMITED`                      | With `Retry-After` header                                                                                 |
| 500  | `INTERNAL_ERROR`                    | Unexpected; no internal details leaked                                                                    |

Every response carries `X-Request-Id`.

### 1.5 Permissions

Permissions are checked by `@RequirePermission()` against the role map in `server-common`.

| Permission                                                    | Owner | Admin | Editor | Viewer |
| ------------------------------------------------------------- | :---: | :---: | :----: | :----: |
| `workspace.read`                                              |   ✔   |   ✔   |   ✔    |   ✔    |
| `workspace.update`                                            |   ✔   |   ✔   |        |        |
| `workspace.delete`                                            |   ✔   |       |        |        |
| `members.read`                                                |   ✔   |   ✔   |   ✔    |   ✔    |
| `members.manage` (invite, change role, remove)                |   ✔   |  ✔¹   |        |        |
| `workflows.read`                                              |   ✔   |   ✔   |   ✔    |   ✔    |
| `workflows.write` (create, edit, duplicate, delete, test run) |   ✔   |   ✔   |   ✔    |        |
| `workflows.publish` (publish, activate, deactivate, archive)  |   ✔   |   ✔   |   ✔    |        |
| `executions.read`                                             |   ✔   |   ✔   |   ✔    |   ✔    |
| `executions.run` (manual run, retry, cancel)                  |   ✔   |   ✔   |   ✔    |        |
| `credentials.read` (metadata only)                            |   ✔   |   ✔   |   ✔    |   ✔    |
| `credentials.write`                                           |   ✔   |   ✔   |   ✔    |        |
| `audit.read`                                                  |   ✔   |   ✔   |        |        |

¹ Admins cannot change or remove the Owner, and cannot grant Admin. Only the Owner can transfer ownership.

### 1.6 Rate limits (per IP unless stated)

| Route group                                        | Limit                                        |
| -------------------------------------------------- | -------------------------------------------- |
| `auth/login`, `auth/register`                      | 10 / 15 min                                  |
| `auth/forgot-password`, `auth/resend-verification` | 5 / hour, plus 3 / hour per email            |
| Other authenticated routes                         | 300 / min per user                           |
| `POST {ws}/workflows/:id/execute`                  | 30 / min per user                            |
| Webhook intake                                     | 60 / min per webhook endpoint (configurable) |

---

## 2. Endpoint Summary

| #   | Method | Path                                                        | Permission                                   |
| --- | ------ | ----------------------------------------------------------- | -------------------------------------------- |
|     |        | **Auth**                                                    |                                              |
| A1  | POST   | `{v1}/auth/register`                                        | public                                       |
| A2  | POST   | `{v1}/auth/login`                                           | public                                       |
| A3  | POST   | `{v1}/auth/refresh`                                         | refresh cookie                               |
| A4  | POST   | `{v1}/auth/logout`                                          | refresh cookie                               |
| A5  | POST   | `{v1}/auth/verify-email`                                    | public (token)                               |
| A6  | POST   | `{v1}/auth/resend-verification`                             | authenticated                                |
| A7  | POST   | `{v1}/auth/forgot-password`                                 | public                                       |
| A8  | POST   | `{v1}/auth/reset-password`                                  | public (token)                               |
| A9  | GET    | `{v1}/auth/me`                                              | authenticated                                |
|     |        | **Users**                                                   |                                              |
| U1  | PATCH  | `{v1}/users/me`                                             | authenticated                                |
| U2  | POST   | `{v1}/users/me/change-password`                             | authenticated                                |
|     |        | **Workspaces**                                              |                                              |
| W1  | GET    | `{v1}/workspaces`                                           | authenticated                                |
| W2  | POST   | `{v1}/workspaces`                                           | authenticated, verified email                |
| W3  | GET    | `{ws}`                                                      | `workspace.read`                             |
| W4  | PATCH  | `{ws}`                                                      | `workspace.update`                           |
| W5  | DELETE | `{ws}`                                                      | `workspace.delete`                           |
| W6  | POST   | `{ws}/transfer-ownership`                                   | Owner                                        |
|     |        | **Members and invitations**                                 |                                              |
| M1  | GET    | `{ws}/members`                                              | `members.read`                               |
| M2  | PATCH  | `{ws}/members/:memberId`                                    | `members.manage`                             |
| M3  | DELETE | `{ws}/members/:memberId`                                    | `members.manage`, or self (leave)            |
| M4  | GET    | `{ws}/invitations`                                          | `members.manage`                             |
| M5  | POST   | `{ws}/invitations`                                          | `members.manage`                             |
| M6  | DELETE | `{ws}/invitations/:invitationId`                            | `members.manage`                             |
| M7  | GET    | `{v1}/invitations/:token`                                   | public (token)                               |
| M8  | POST   | `{v1}/invitations/:token/accept`                            | authenticated, email must match              |
|     |        | **Workflows**                                               |                                              |
| F1  | GET    | `{ws}/workflows`                                            | `workflows.read`                             |
| F2  | POST   | `{ws}/workflows`                                            | `workflows.write`                            |
| F3  | GET    | `{ws}/workflows/:workflowId`                                | `workflows.read`                             |
| F4  | PATCH  | `{ws}/workflows/:workflowId`                                | `workflows.write`                            |
| F5  | DELETE | `{ws}/workflows/:workflowId`                                | `workflows.write`                            |
| F6  | POST   | `{ws}/workflows/:workflowId/duplicate`                      | `workflows.write`                            |
| F7  | POST   | `{ws}/workflows/:workflowId/validate`                       | `workflows.read`                             |
| F8  | POST   | `{ws}/workflows/:workflowId/publish`                        | `workflows.publish`                          |
| F9  | POST   | `{ws}/workflows/:workflowId/activate`                       | `workflows.publish`                          |
| F10 | POST   | `{ws}/workflows/:workflowId/deactivate`                     | `workflows.publish`                          |
| F11 | POST   | `{ws}/workflows/:workflowId/archive`                        | `workflows.publish`                          |
| F12 | POST   | `{ws}/workflows/:workflowId/restore`                        | `workflows.publish`                          |
| F13 | POST   | `{ws}/workflows/:workflowId/execute`                        | `executions.run`                             |
|     |        | **Versions**                                                |                                              |
| V1  | GET    | `{ws}/workflows/:workflowId/versions`                       | `workflows.read`                             |
| V2  | GET    | `{ws}/workflows/:workflowId/versions/:versionId`            | `workflows.read`                             |
| V3  | POST   | `{ws}/workflows/:workflowId/versions/:versionId/restore`    | `workflows.write`                            |
|     |        | **Triggers**                                                |                                              |
| T1  | GET    | `{ws}/workflows/:workflowId/webhooks`                       | `workflows.read`                             |
| T2  | POST   | `{ws}/workflows/:workflowId/webhooks/:nodeId/rotate-secret` | `workflows.publish`                          |
| T3  | POST   | `{v1}/webhooks/:publicId`                                   | HMAC signature                               |
|     |        | **Tags**                                                    |                                              |
| G1  | GET    | `{ws}/tags`                                                 | `workflows.read`                             |
| G2  | POST   | `{ws}/tags`                                                 | `workflows.write`                            |
| G3  | PATCH  | `{ws}/tags/:tagId`                                          | `workflows.write`                            |
| G4  | DELETE | `{ws}/tags/:tagId`                                          | `workflows.write`                            |
|     |        | **Executions**                                              |                                              |
| E1  | GET    | `{ws}/executions`                                           | `executions.read`                            |
| E2  | GET    | `{ws}/executions/:executionId`                              | `executions.read`                            |
| E3  | GET    | `{ws}/executions/:executionId/nodes/:nodeId`                | `executions.read`                            |
| E4  | GET    | `{ws}/executions/:executionId/logs`                         | `executions.read`                            |
| E5  | POST   | `{ws}/executions/:executionId/cancel`                       | `executions.run`                             |
| E6  | POST   | `{ws}/executions/:executionId/retry`                        | `executions.run`                             |
|     |        | **Credentials**                                             |                                              |
| C1  | GET    | `{ws}/credentials`                                          | `credentials.read`                           |
| C2  | POST   | `{ws}/credentials`                                          | `credentials.write`                          |
| C3  | GET    | `{ws}/credentials/:credentialId`                            | `credentials.read`                           |
| C4  | PATCH  | `{ws}/credentials/:credentialId`                            | `credentials.write`                          |
| C5  | DELETE | `{ws}/credentials/:credentialId`                            | `credentials.write`                          |
| C6  | POST   | `{ws}/credentials/:credentialId/test`                       | `credentials.write`                          |
|     |        | **Catalog, audit, stats, health**                           |                                              |
| N1  | GET    | `{v1}/node-types`                                           | authenticated                                |
| N2  | GET    | `{v1}/credential-types`                                     | authenticated                                |
| L1  | GET    | `{ws}/audit-logs`                                           | `audit.read`                                 |
| S1  | GET    | `{ws}/stats`                                                | `executions.read`                            |
| H1  | GET    | `/health/live`                                              | public                                       |
| H2  | GET    | `/health/ready`                                             | public (internal network only in production) |

---

## 3. Endpoint Details

Notation: **Auth** = authentication, **Perm** = permission, **Body** = request body, **200/201/202/204** = success response, **Errors** = endpoint-specific errors in addition to the common ones in 1.4 (400, 401, 404, 429 apply wherever relevant).

### 3.1 Auth

**A1 `POST {v1}/auth/register`**: Create an account and a personal workspace; send the verification email.

- Auth: none · Rate limited.
- Body: `{ email: string(email, ≤255), password: string(12–128), name: string(1–100) }`.
- Validation: email lower-cased; password must not equal the email; checked against a short list of common passwords.
- 201: `{ data: { user, accessToken } }` and sets `ff_refresh` cookie. `user` = `{ id, email, name, emailVerified, createdAt }`.
- Errors: 409 `EMAIL_TAKEN`.

**A2 `POST {v1}/auth/login`**: Log in.

- Auth: none · Rate limited.
- Body: `{ email, password }`.
- 200: `{ data: { user, accessToken } }` + `ff_refresh` cookie. Audit `auth.login`.
- Errors: 401 `INVALID_CREDENTIALS` (same message for unknown email and wrong password; Argon2 verify runs against a dummy hash for unknown emails to equalize timing).

**A3 `POST {v1}/auth/refresh`**: Rotate the refresh token, issue a new access token.

- Auth: `ff_refresh` cookie + Origin check. No body.
- 200: `{ data: { accessToken } }` + new `ff_refresh` cookie.
- Errors: 401 `INVALID_REFRESH_TOKEN`; 401 `REFRESH_TOKEN_REUSED` (family revoked, audit `auth.token_reuse_detected`).

**A4 `POST {v1}/auth/logout`**: Revoke the refresh token family; clear the cookie.

- Auth: `ff_refresh` cookie + Origin check. Body: `{ allDevices?: boolean }`.
- 204. Always succeeds, even with a missing cookie.

**A5 `POST {v1}/auth/verify-email`**: Mark email verified.

- Body: `{ token: string }`. 200: `{ data: { user } }`.
- Errors: 400 `INVALID_OR_EXPIRED_TOKEN`.

**A6 `POST {v1}/auth/resend-verification`**: Send a new verification email.

- Auth: bearer. No body. 204.
- Errors: 409 `ALREADY_VERIFIED`.

**A7 `POST {v1}/auth/forgot-password`**: Send a reset email if the account exists.

- Body: `{ email }`. 204 **always** (never reveals whether the email exists).

**A8 `POST {v1}/auth/reset-password`**: Set a new password with a reset token.

- Body: `{ token, password }` (same password rules as A1).
- 204. Revokes all refresh tokens of the user. Audit `auth.password_reset`.
- Errors: 400 `INVALID_OR_EXPIRED_TOKEN`.

**A9 `GET {v1}/auth/me`**: Current user and memberships.

- 200: `{ data: { user, workspaces: [{ id, name, slug, role, isPersonal }] } }`.

### 3.2 Users

**U1 `PATCH {v1}/users/me`**: Update profile. Body: `{ name?: string(1–100) }`. 200: `{ data: user }`.

**U2 `POST {v1}/users/me/change-password`**: Body: `{ currentPassword, newPassword }`. 204. Revokes all other refresh token families. Audit `auth.password_changed`.

- Errors: 400 `INVALID_CURRENT_PASSWORD`.

### 3.3 Workspaces

**W1 `GET {v1}/workspaces`**: Workspaces the user belongs to. 200: `{ data: [{ id, name, slug, role, isPersonal, memberCount }] }` (not paginated; a user has few).

**W2 `POST {v1}/workspaces`**: Create; caller becomes Owner.

- Body: `{ name: string(1–100) }`. Slug generated from the name and made unique.
- 201: `{ data: workspace }`. Errors: 403 `EMAIL_NOT_VERIFIED`; 409 `WORKSPACE_LIMIT_REACHED` (max 10 owned).

**W3 `GET {ws}`**: 200: `{ data: { id, name, slug, isPersonal, createdAt, role } }`.

**W4 `PATCH {ws}`**: Body: `{ name?: string(1–100) }`. 200: `{ data: workspace }`. Audit `workspace.updated`.

**W5 `DELETE {ws}`**: Delete the workspace and everything in it (triggers removed from BullMQ first).

- Body: `{ confirmName: string }` must equal the workspace name.
- 204. Errors: 409 `CANNOT_DELETE_PERSONAL_WORKSPACE`; 400 `CONFIRMATION_MISMATCH`.

**W6 `POST {ws}/transfer-ownership`**: Body: `{ memberId }`. Target becomes Owner; caller becomes Admin. 200: `{ data: members }`. Audit `member.ownership_transferred`.

### 3.4 Members and invitations

**M1 `GET {ws}/members`**: Offset-paginated. Query: `search?`, `role?`. 200: items `{ id, user: { id, name, email }, role, createdAt }`.

**M2 `PATCH {ws}/members/:memberId`**: Body: `{ role: ADMIN | EDITOR | VIEWER }`.

- 200: `{ data: member }`. Audit `member.role_changed`.
- Errors: 403 `FORBIDDEN` (Admin changing Owner or granting Admin); 409 `CANNOT_CHANGE_OWNER_ROLE` (use W6).

**M3 `DELETE {ws}/members/:memberId`**: Remove a member, or leave when it is the caller. 204. Audit `member.removed`. The removed user's sockets are disconnected from the workspace rooms.

- Errors: 409 `OWNER_CANNOT_LEAVE`.

**M4 `GET {ws}/invitations`**: Pending invitations. Offset-paginated. Items `{ id, email, role, invitedBy, expiresAt, createdAt }`.

**M5 `POST {ws}/invitations`**: Body: `{ email, role: ADMIN | EDITOR | VIEWER }`. Sends an email with a link containing the token.

- 201: `{ data: invitation }`. Audit `member.invited`.
- Errors: 409 `ALREADY_MEMBER`, 409 `INVITATION_PENDING`; 403 when an Admin invites as Admin.

**M6 `DELETE {ws}/invitations/:invitationId`**: Revoke. 204.

**M7 `GET {v1}/invitations/:token`**: Preview for the accept page. 200: `{ data: { workspaceName, invitedByName, email, role, expiresAt } }`. Errors: 404 for invalid, used or expired tokens.

**M8 `POST {v1}/invitations/:token/accept`**: Join the workspace.

- Auth: bearer; caller's email must equal the invitation email.
- 200: `{ data: { workspace, role } }`. Audit `member.joined`.
- Errors: 403 `INVITATION_EMAIL_MISMATCH`; 404.

### 3.5 Workflows

Workflow summary object: `{ id, name, description, status, hasUnpublishedChanges, publishedVersion: { id, versionNumber } | null, tags: [{ id, name, color }], triggerTypes: string[], lastExecution: { id, status, createdAt } | null, createdAt, updatedAt }`.
Full workflow object: summary + `{ draftGraph, draftRevision, createdBy, updatedBy }`.

**F1 `GET {ws}/workflows`**: Offset-paginated.

- Query: `search?` (name contains, ≤100 chars), `status?` (repeatable), `tagId?` (repeatable), `sort?` = `updatedAt|name|createdAt`, default `updatedAt:desc`. Archived workflows are excluded unless `status=ARCHIVED` is requested.
- 200: summaries.

**F2 `POST {ws}/workflows`**: Body: `{ name: string(1–150), description?: string(≤1000), tagIds?: string[], graph?: WorkflowGraph }`. Without a graph, starts with a Manual Trigger node.

- Validation: save-time graph validation (engine doc §4.1) as errors for schema problems; other issues returned as `warnings`.
- 201: `{ data: workflow, meta: { warnings } }`. Status `DRAFT`.

**F3 `GET {ws}/workflows/:workflowId`**: 200: full workflow.

**F4 `PATCH {ws}/workflows/:workflowId`**: Save draft and/or metadata.

- Body: `{ expectedRevision: int, name?, description?, tagIds?, graph? }`.
- Validation as F2. Archived workflows cannot be edited.
- 200: `{ data: workflow, meta: { warnings } }` with incremented `draftRevision`.
- Errors: 409 `WORKFLOW_REVISION_CONFLICT` (`details.currentRevision`, R14); 409 `WORKFLOW_ARCHIVED`.

**F5 `DELETE {ws}/workflows/:workflowId`**: Deletes workflow, versions, triggers and executions. Active workflows must be deactivated first.

- 204. Audit `workflow.deleted` (with name). Errors: 409 `WORKFLOW_ACTIVE`.

**F6 `POST {ws}/workflows/:workflowId/duplicate`**: Copies name (" (copy)"), description, tags and **draft** graph. Credentials references are kept; webhook IDs are not (new ones on publish).

- Body: `{ name?: string }`. 201: full workflow, status `DRAFT`.

**F7 `POST {ws}/workflows/:workflowId/validate`**: Run publish-time validation on the current draft without publishing.

- 200: `{ data: { valid: boolean, issues: [{ code, severity, nodeId?, edgeId?, path?, message }] } }`.

**F8 `POST {ws}/workflows/:workflowId/publish`**: Create a new immutable version from the draft and sync trigger tables. If the workflow is `ACTIVE`, its BullMQ schedules are updated to the new version.

- Body: `{ expectedRevision: int, changeNote?: string(≤500) }`.
- 201: `{ data: { version: { id, versionNumber, createdAt }, workflow } }`. A `DRAFT` workflow becomes `INACTIVE`. Audit `workflow.published`.
- Errors: 422 `WORKFLOW_INVALID`; 409 `WORKFLOW_REVISION_CONFLICT`; 409 `NO_CHANGES` (draft identical to current version).

**F9 `POST {ws}/workflows/:workflowId/activate`**: Turn on webhooks and schedules for the published version.

- 200: `{ data: workflow }` (`ACTIVE`). Audit `workflow.activated`.
- Errors: 409 `NOT_PUBLISHED`; 409 `WORKFLOW_ARCHIVED`; 409 `ALREADY_ACTIVE` is **not** an error (idempotent, returns 200).

**F10 `POST {ws}/workflows/:workflowId/deactivate`**: Turn triggers off. Running executions continue. Idempotent. 200: `{ data: workflow }` (`INACTIVE`). Audit `workflow.deactivated`.

**F11 `POST {ws}/workflows/:workflowId/archive`**: Deactivate if needed, then `ARCHIVED`. 200.

**F12 `POST {ws}/workflows/:workflowId/restore`**: `ARCHIVED` → `INACTIVE` (or `DRAFT` if never published). 200.

**F13 `POST {ws}/workflows/:workflowId/execute`**: Start a run.

- Body: `{ mode: "MANUAL" | "TEST", triggerNodeId?: string, input?: JsonValue (≤256 KB), expectedRevision?: int }`.
  - `MANUAL` runs the published version (409 `NOT_PUBLISHED` otherwise).
  - `TEST` runs the current draft after publish-time validation; requires `expectedRevision` so the user runs exactly what they see.
  - `triggerNodeId` must be a Manual Trigger, or any trigger in `TEST` mode (input used as the trigger output). Defaults to the only manual trigger.
- 202: `{ data: { executionId, status: "QUEUED" } }`.
- Errors: 422 `WORKFLOW_INVALID`; 409 `NOT_PUBLISHED`; 409 `WORKFLOW_REVISION_CONFLICT`; 400 `INVALID_TRIGGER_NODE`; 429 `EXECUTION_QUOTA_EXCEEDED` (`DEMO_MODE`).

### 3.6 Versions

**V1 `GET {ws}/workflows/:workflowId/versions`**: Offset-paginated, newest first. Items `{ id, versionNumber, changeNote, publishedBy, createdAt, isCurrent }`.

**V2 `GET .../versions/:versionId`**: 200: item + `graph`.

**V3 `POST .../versions/:versionId/restore`**: Copy that version's graph into the draft.

- Body: `{ expectedRevision }`. 200: full workflow with new revision. Does not publish.
- Errors: 409 `WORKFLOW_REVISION_CONFLICT`.

### 3.7 Tags

**G1** list (all, not paginated). **G2** body `{ name: string(1–50), color: "#RRGGBB" }` → 201, 409 `TAG_EXISTS`. **G3** same fields optional → 200. **G4** → 204 (removes the tag from workflows).

### 3.8 Webhook management

**T1 `GET {ws}/workflows/:workflowId/webhooks`**: Webhook endpoints of the published version.

- 200: `{ data: [{ nodeId, nodeName, url, method, requireSignature, isActive, signingSecret? }] }`. `signingSecret` only for `workflows.publish`.

**T2 `POST .../webhooks/:nodeId/rotate-secret`**: New signing secret. 200: `{ data: { signingSecret } }`. Audit `webhook.secret_rotated`.

### 3.9 Webhook intake

**T3 `POST {v1}/webhooks/:publicId`** (also accepts the method configured on the node)

- Auth: none; verified by signature when `requireSignature` is true.
- Headers: `X-FlowForge-Timestamp` (Unix seconds), `X-FlowForge-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>`, optional `Idempotency-Key` (≤255 chars).
- Body: any JSON, form or text body ≤ 1 MB. Kept raw for signature verification.
- Checks in order: endpoint exists and is active (else 404) → rate limit → size → timestamp within 5 minutes → constant-time signature comparison → create execution with `dedupe_key`.
- 202: `{ data: { executionId } }`. A repeated `Idempotency-Key` returns 202 with the **original** `executionId`.
- Errors: 401 `INVALID_SIGNATURE`; 401 `TIMESTAMP_OUT_OF_RANGE`; 404 `NOT_FOUND` (unknown or inactive); 405 `METHOD_NOT_ALLOWED`; 413; 429.
- Trigger output passed to the workflow: `{ body, query, headers }`, with `authorization`, `cookie` and the signature headers removed.

### 3.10 Executions

Execution summary: `{ id, workflow: { id, name }, versionNumber | null, mode, status, triggerNodeId, triggeredBy, retryOfId, errorCode, errorMessage, queuedAt, startedAt, finishedAt, durationMs, createdAt }`.

**E1 `GET {ws}/executions`**: Cursor-paginated, newest first.

- Query: `workflowId?`, `status?` (repeatable), `mode?` (repeatable), `from?`, `to?` (ISO dates).
- 200: summaries.

**E2 `GET {ws}/executions/:executionId`**: Summary + `graph` (the version or draft snapshot that ran), `triggerData`, `eventSeq`, and `nodes: [{ nodeId, nodeType, status, attempt, outputBranch, outputPreview, outputTruncated, error, startedAt, finishedAt, durationMs }]`. The client loads this, then applies socket events with a higher `seq` (R11).

**E3 `GET {ws}/executions/:executionId/nodes/:nodeId`**: Full node result: `{ nodeId, status, input, output, outputTruncated, error, attempt, ... }`. `input` is derived from upstream outputs (schema doc §8.2).

**E4 `GET {ws}/executions/:executionId/logs`**: Cursor-paginated, oldest first. Query: `nodeId?`, `level?` (minimum level). Items `{ id, nodeId, level, message, data, createdAt }`.

**E5 `POST {ws}/executions/:executionId/cancel`**: 202: `{ data: { status } }` (`CANCELLED` immediately for queued/waiting, otherwise unchanged until the worker stops it). Idempotent.

- Errors: 409 `EXECUTION_FINISHED`.

**E6 `POST {ws}/executions/:executionId/retry`**: Only for `FAILED` or `CANCELLED` executions (engine doc §5.9).

- 202: `{ data: { executionId } }` (new execution).
- Errors: 409 `EXECUTION_NOT_RETRYABLE`; 409 `WORKFLOW_ARCHIVED`.

### 3.11 Credentials

Credential object: `{ id, name, type, createdBy, lastUsedAt, createdAt, updatedAt, usedBy?: [{ workflowId, name }] }`. **Secret values are never returned.**

**C1 `GET {ws}/credentials`**: Offset-paginated. Query: `type?`, `search?`.

**C2 `POST {ws}/credentials`**: Body: `{ name: string(1–100), type: string, data: object }`. `data` is validated against the credential type's schema, then encrypted.

- 201: credential. Audit `credential.created`.
- Errors: 400 `UNKNOWN_CREDENTIAL_TYPE`; 409 `CREDENTIAL_NAME_TAKEN`.

**C3 `GET {ws}/credentials/:credentialId`**: Credential with `usedBy` and `fields: [{ name, isSet: true }]` so the form can show which fields have values.

**C4 `PATCH {ws}/credentials/:credentialId`**: Body: `{ name?, data? }`. Fields omitted from `data` keep their current value, so the user does not have to re-enter every secret. 200. Audit `credential.updated` (field names only).

**C5 `DELETE {ws}/credentials/:credentialId`**: 204. Audit `credential.deleted`.

- Errors: 409 `CREDENTIAL_IN_USE` (`details.workflows`).

**C6 `POST {ws}/credentials/:credentialId/test`**: Check the credential works (SMTP connect and auth; HTTP types skip with `testable: false`). Runs in the worker through a short-lived job, with a 10 s timeout.

- 200: `{ data: { ok: boolean, message } }`.

### 3.12 Catalog

**N1 `GET {v1}/node-types`**: 200: `{ data: [{ type, typeVersion, category, displayName, description, icon, inputs, outputs, credentialSlots, configSchema (JSON Schema), outputSchema? }] }`. Cached with `ETag`. The web app imports the same definitions from `@flowforge/nodes`; this endpoint is for the Integrations page and external clients.

**N2 `GET {v1}/credential-types`**: 200: `{ data: [{ type, displayName, fields: [{ name, label, kind: text | password | number | boolean, required }], testable }] }`.

### 3.13 Audit logs

**L1 `GET {ws}/audit-logs`**: Cursor-paginated, newest first. Query: `action?` (prefix, e.g. `member.`), `actorUserId?`, `from?`, `to?`. Items `{ id, action, actor: { id, name } | null, targetType, targetId, metadata, ipAddress, createdAt }`.

### 3.14 Stats

**S1 `GET {ws}/stats`**: Query: `range = 24h | 7d | 30d` (default 7d).

- 200: `{ data: { totals: { executions, success, failed, cancelled, successRate }, byDay: [{ date, success, failed }], avgDurationMs, activeWorkflows, topFailingWorkflows: [{ workflowId, name, failures }], queue: { waiting, active, delayed } } }`.
- `queue` counts are for the whole system, shown only for awareness.

### 3.15 Health

**H1 `GET /health/live`**: 200 if the process is up. **H2 `GET /health/ready`**: 200 when MySQL and Redis respond; 503 otherwise. Not under `/api/v1` and not rate limited.

---

## 4. Real-Time API (Socket.IO)

- Path `/socket.io`. Connect with `auth: { token: accessToken }`; invalid or expired tokens are rejected with `connect_error` `UNAUTHENTICATED`. The client reconnects with a fresh token after refreshing.
- Client → server:
  - `workspace:join { workspaceId }` → ack `{ ok }` (needs `workspace.read`)
  - `execution:join { workspaceId, executionId }` → ack `{ ok, eventSeq }` (needs `executions.read`)
  - `execution:leave { executionId }`
- Server → client events and payloads: see [execution-engine.md §6](../engine/execution-engine.md).
- Membership changes (M3) remove the user's sockets from that workspace's rooms immediately, on every API instance (each socket is also in `user:{userId}`).
- Join acks for a workspace or execution the user cannot see are `{ ok: false, code: 'NOT_FOUND' }`, as REST answers 404.
