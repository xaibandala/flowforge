# Database Schema

Status: STEP 4 of the planning phase. MySQL 8.4 with Prisma. Follows [ADR-0002](../architecture/decisions/0002-database-is-execution-source-of-truth.md) and [ADR-0003](../architecture/decisions/0003-graph-stored-as-json.md).

---

## 1. Conventions

| Topic              | Rule                                                                                                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table names        | `snake_case`, plural (Prisma models are `PascalCase` with `@@map`)                                                                                                                                                                |
| Primary keys       | UUIDv7 as `CHAR(36)`. Time-ordered, so inserts stay at the end of the InnoDB index; not guessable like auto-increment IDs. Exception: high-volume append-only tables (`execution_logs`, `audit_logs`) use `BIGINT AUTO_INCREMENT` |
| Timestamps         | `DATETIME(3)`, always UTC. `created_at` on every table, `updated_at` on every mutable table                                                                                                                                       |
| Enums              | MySQL `ENUM` through Prisma enums                                                                                                                                                                                                 |
| JSON               | Only for documents read and written whole (graphs, node config and output, trigger payloads, log data). Anything filtered or sorted is a normal column (R10)                                                                      |
| Secrets and tokens | Never stored in plaintext. Tokens as SHA-256 hashes; credentials and webhook secrets encrypted with AES-256-GCM (R7)                                                                                                              |
| Charset            | `utf8mb4`, collation `utf8mb4_0900_ai_ci` (case-insensitive, so unique email and name checks ignore case)                                                                                                                         |
| Deletes            | Foreign keys use `CASCADE` where the child cannot exist without the parent, `SET NULL` for optional references to users, `RESTRICT` otherwise                                                                                     |

In the tables below, `PK` = primary key, `FK` = foreign key, `UQ` = unique, `IX` = index, `?` = nullable.

---

## 2. Entity Relationship Overview

```mermaid
erDiagram
    users ||--o{ refresh_tokens : has
    users ||--o{ user_tokens : has
    users ||--o{ workspace_members : "is member"
    workspaces ||--o{ workspace_members : has
    workspaces ||--o{ workspace_invitations : has
    workspaces ||--o{ workflows : owns
    workspaces ||--o{ credentials : owns
    workspaces ||--o{ tags : owns
    workspaces ||--o{ audit_logs : records
    workflows ||--o{ workflow_versions : "published as"
    workflows ||--o| workflow_versions : "current published"
    workflows ||--o{ workflow_tags : tagged
    tags ||--o{ workflow_tags : applied
    workflows ||--o{ webhook_endpoints : exposes
    workflows ||--o{ scheduled_triggers : "scheduled by"
    workflows ||--o{ executions : runs
    workflow_versions ||--o{ executions : "executed as"
    executions ||--o{ node_executions : contains
    executions ||--o{ execution_logs : logs
    executions ||--o{ executions : "retry of"
```

---

## 3. Identity

### 3.1 `users`

| Column                 | Type         | Notes                  |
| ---------------------- | ------------ | ---------------------- |
| id                     | CHAR(36)     | PK                     |
| email                  | VARCHAR(255) | UQ. Stored lower-cased |
| password_hash          | VARCHAR(255) | Argon2id               |
| name                   | VARCHAR(100) |                        |
| email_verified_at      | DATETIME(3)? | Null until verified    |
| last_login_at          | DATETIME(3)? |                        |
| created_at, updated_at | DATETIME(3)  |                        |

### 3.2 `refresh_tokens`

Supports rotation and reuse detection (R15). Every refresh creates a new row in the same family and marks the old one used.

| Column     | Type          | Notes                                                              |
| ---------- | ------------- | ------------------------------------------------------------------ |
| id         | CHAR(36)      | PK                                                                 |
| user_id    | CHAR(36)      | FK → users, CASCADE                                                |
| family_id  | CHAR(36)      | Same for every token descended from one login                      |
| token_hash | CHAR(64)      | UQ. SHA-256 of the token                                           |
| expires_at | DATETIME(3)   |                                                                    |
| used_at    | DATETIME(3)?  | Set when rotated. Presenting a used token revokes the whole family |
| revoked_at | DATETIME(3)?  | Logout, reuse detection, password change                           |
| user_agent | VARCHAR(255)? |                                                                    |
| ip_address | VARCHAR(45)?  | IPv6-length                                                        |
| created_at | DATETIME(3)   |                                                                    |

Indexes: IX (user_id), IX (family_id), IX (expires_at) for cleanup.

### 3.3 `user_tokens`

Single-use tokens for email verification and password reset.

| Column     | Type                                     | Notes                                |
| ---------- | ---------------------------------------- | ------------------------------------ |
| id         | CHAR(36)                                 | PK                                   |
| user_id    | CHAR(36)                                 | FK → users, CASCADE                  |
| type       | ENUM(EMAIL_VERIFICATION, PASSWORD_RESET) |                                      |
| token_hash | CHAR(64)                                 | UQ                                   |
| expires_at | DATETIME(3)                              | 24 h for verification, 1 h for reset |
| used_at    | DATETIME(3)?                             |                                      |
| created_at | DATETIME(3)                              |                                      |

Indexes: IX (user_id, type). Issuing a new token of a type invalidates older unused ones.

---

## 4. Tenancy

### 4.1 `workspaces`

| Column                 | Type         | Notes                                 |
| ---------------------- | ------------ | ------------------------------------- |
| id                     | CHAR(36)     | PK                                    |
| name                   | VARCHAR(100) |                                       |
| slug                   | VARCHAR(100) | UQ. Used in frontend URLs             |
| is_personal            | BOOLEAN      | Created automatically at registration |
| created_by_id          | CHAR(36)?    | FK → users, SET NULL                  |
| created_at, updated_at | DATETIME(3)  |                                       |

### 4.2 `workspace_members`

| Column                 | Type                               | Notes                                                              |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------ |
| id                     | CHAR(36)                           | PK                                                                 |
| workspace_id           | CHAR(36)                           | FK → workspaces, CASCADE                                           |
| user_id                | CHAR(36)                           | FK → users, CASCADE                                                |
| role                   | ENUM(OWNER, ADMIN, EDITOR, VIEWER) | Permissions per role live in code (`server-common` permission map) |
| created_at, updated_at | DATETIME(3)                        |                                                                    |

Constraints: UQ (workspace_id, user_id); IX (user_id) for "my workspaces". The rule "a workspace always has exactly one owner" is enforced in the service inside a transaction, because MySQL cannot express it as a constraint.

### 4.3 `workspace_invitations`

| Column        | Type                        | Notes                                             |
| ------------- | --------------------------- | ------------------------------------------------- |
| id            | CHAR(36)                    | PK                                                |
| workspace_id  | CHAR(36)                    | FK → workspaces, CASCADE                          |
| email         | VARCHAR(255)                | Lower-cased                                       |
| role          | ENUM(ADMIN, EDITOR, VIEWER) | Owner cannot be invited; ownership is transferred |
| token_hash    | CHAR(64)                    | UQ                                                |
| invited_by_id | CHAR(36)?                   | FK → users, SET NULL                              |
| expires_at    | DATETIME(3)                 | 7 days                                            |
| accepted_at   | DATETIME(3)?                |                                                   |
| revoked_at    | DATETIME(3)?                |                                                   |
| created_at    | DATETIME(3)                 |                                                   |

Indexes: IX (workspace_id, email).

---

## 5. Workflows

### 5.1 `workflows`

| Column                       | Type                                    | Notes                                                                                             |
| ---------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| id                           | CHAR(36)                                | PK                                                                                                |
| workspace_id                 | CHAR(36)                                | FK → workspaces, CASCADE                                                                          |
| name                         | VARCHAR(150)                            |                                                                                                   |
| description                  | VARCHAR(1000)?                          |                                                                                                   |
| status                       | ENUM(DRAFT, ACTIVE, INACTIVE, ARCHIVED) | DRAFT = never published; ACTIVE = published and triggers live; INACTIVE = published, triggers off |
| draft_graph                  | JSON                                    | Editable graph (shape defined in `docs/engine/`)                                                  |
| draft_revision               | INT                                     | Starts at 1, incremented on every save. A save with a stale revision returns 409 (R14)            |
| has_unpublished_changes      | BOOLEAN                                 | True when the draft differs from the published version                                            |
| published_version_id         | CHAR(36)?                               | FK → workflow_versions, SET NULL. UQ                                                              |
| created_by_id, updated_by_id | CHAR(36)?                               | FK → users, SET NULL                                                                              |
| created_at, updated_at       | DATETIME(3)                             |                                                                                                   |

Indexes: IX (workspace_id, status, updated_at), IX (workspace_id, name) for search by prefix.

**Delete vs archive:** archiving hides a workflow and turns its triggers off but keeps history. Deleting removes the workflow, its versions, triggers and executions (CASCADE); the audit log keeps a record.

### 5.2 `workflow_versions`

Immutable once created.

| Column               | Type          | Notes                                                   |
| -------------------- | ------------- | ------------------------------------------------------- |
| id                   | CHAR(36)      | PK                                                      |
| workflow_id          | CHAR(36)      | FK → workflows, CASCADE                                 |
| version_number       | INT           | 1, 2, 3 ... per workflow                                |
| graph                | JSON          | Snapshot of the draft at publish time                   |
| graph_schema_version | SMALLINT      | Format version of the graph JSON, for future migrations |
| change_note          | VARCHAR(500)? |                                                         |
| published_by_id      | CHAR(36)?     | FK → users, SET NULL                                    |
| created_at           | DATETIME(3)   |                                                         |

Constraints: UQ (workflow_id, version_number).

### 5.3 `tags` and `workflow_tags`

Tags were chosen over folders: a workflow can have several tags, and tags need no tree logic.

`tags`: id CHAR(36) PK · workspace_id FK → workspaces CASCADE · name VARCHAR(50) · color CHAR(7) · created_at. UQ (workspace_id, name).

`workflow_tags`: workflow_id FK → workflows CASCADE · tag_id FK → tags CASCADE. PK (workflow_id, tag_id); IX (tag_id).

---

## 6. Triggers

Trigger rows are derived from the **published** graph. Publishing upserts them by `(workflow_id, node_id)` and deletes rows for trigger nodes that no longer exist. Activation sets `is_active`.

### 6.1 `webhook_endpoints`

| Column                   | Type        | Notes                                                                                                                                 |
| ------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| id                       | CHAR(36)    | PK                                                                                                                                    |
| public_id                | CHAR(32)    | UQ. Random, URL-safe; used in `/webhooks/:publicId`. Separate from `id` because UUIDv7 contains a timestamp and is partly predictable |
| workspace_id             | CHAR(36)    | FK → workspaces, CASCADE                                                                                                              |
| workflow_id              | CHAR(36)    | FK → workflows, CASCADE                                                                                                               |
| node_id                  | VARCHAR(64) | Trigger node ID in the graph                                                                                                          |
| signing_secret_encrypted | TEXT        | AES-256-GCM; shown to editors so they can configure senders                                                                           |
| require_signature        | BOOLEAN     | Default true                                                                                                                          |
| is_active                | BOOLEAN     |                                                                                                                                       |
| created_at, updated_at   | DATETIME(3) |                                                                                                                                       |

Constraints: UQ (workflow_id, node_id). The public ID and secret stay the same across publishes so external senders do not need reconfiguring.

Phase 9 added `method` (VARCHAR(10), the HTTP method configured on the node). Rows are created on the first publish with `is_active` false, and switched on by activation (see [webhooks.md](../features/webhooks.md)).

### 6.2 `scheduled_triggers`

| Column                 | Type         | Notes                                     |
| ---------------------- | ------------ | ----------------------------------------- |
| id                     | CHAR(36)     | PK. Also the BullMQ job scheduler ID      |
| workspace_id           | CHAR(36)     | FK → workspaces, CASCADE                  |
| workflow_id            | CHAR(36)     | FK → workflows, CASCADE                   |
| node_id                | VARCHAR(64)  |                                           |
| cron_expression        | VARCHAR(100) | Validated; minimum interval 1 minute (R9) |
| timezone               | VARCHAR(64)  | IANA name, e.g. `Asia/Manila`             |
| is_active              | BOOLEAN      |                                           |
| last_fired_at          | DATETIME(3)? |                                           |
| created_at, updated_at | DATETIME(3)  |                                           |

Constraints: UQ (workflow_id, node_id); IX (is_active) for reconciliation (R12).

Phase 10 added IX (workspace_id). Scheduled executions use `dedupe_key = sch:{scheduled_trigger_id}:{occurrence ms}`, so an occurrence delivered twice creates one execution (see [schedules.md](../features/schedules.md)).

---

## 7. Credentials

### 7.1 `credentials`

| Column                 | Type         | Notes                                                                 |
| ---------------------- | ------------ | --------------------------------------------------------------------- |
| id                     | CHAR(36)     | PK                                                                    |
| workspace_id           | CHAR(36)     | FK → workspaces, CASCADE                                              |
| name                   | VARCHAR(100) |                                                                       |
| type                   | VARCHAR(64)  | Credential type key from the node registry, e.g. `smtp`, `httpBearer` |
| ciphertext             | TEXT         | Base64. Encrypted JSON of the credential fields                       |
| iv                     | CHAR(24)     | Base64 of the 12-byte nonce, new for every write                      |
| auth_tag               | CHAR(24)     | Base64 GCM tag                                                        |
| key_version            | SMALLINT     | Which master key encrypted it; allows key rotation                    |
| created_by_id          | CHAR(36)?    | FK → users, SET NULL                                                  |
| last_used_at           | DATETIME(3)? |                                                                       |
| created_at, updated_at | DATETIME(3)  |                                                                       |

Constraints: UQ (workspace_id, name); IX (workspace_id, type).

Graph nodes reference credentials by ID. Deleting a credential used by a published or draft graph in the workspace is refused with a list of the workflows using it. The workspace has a bounded number of workflows, so this check scans their graphs in the service rather than keeping a separate reference table.

---

## 8. Executions

### 8.1 `executions`

| Column                             | Type                                                                | Notes                                                                |
| ---------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| id                                 | CHAR(36)                                                            | PK. BullMQ job ID is `exec:{id}`                                     |
| workspace_id                       | CHAR(36)                                                            | FK → workspaces, CASCADE. Copied for fast scoped listing             |
| workflow_id                        | CHAR(36)                                                            | FK → workflows, CASCADE                                              |
| workflow_version_id                | CHAR(36)?                                                           | FK → workflow_versions, CASCADE. Null for test runs of the draft     |
| draft_graph_snapshot               | JSON?                                                               | Only for test runs: copy of the draft that ran                       |
| mode                               | ENUM(MANUAL, TEST, WEBHOOK, SCHEDULE, RETRY)                        | MANUAL runs the published version, TEST runs the draft               |
| status                             | ENUM(PENDING, QUEUED, RUNNING, WAITING, SUCCESS, FAILED, CANCELLED) |                                                                      |
| trigger_node_id                    | VARCHAR(64)                                                         | Which trigger started it                                             |
| trigger_data                       | JSON?                                                               | Webhook body, schedule time, manual input. Capped at 256 KB          |
| triggered_by_id                    | CHAR(36)?                                                           | FK → users, SET NULL. Null for webhook and schedule                  |
| retry_of_id                        | CHAR(36)?                                                           | FK → executions, SET NULL                                            |
| dedupe_key                         | VARCHAR(255)?                                                       | `wh:{endpointId}:{idempotencyKey}` or `sched:{triggerId}:{fireTime}` |
| priority                           | TINYINT                                                             | 1 = manual/test, 2 = webhook, 3 = schedule                           |
| resume_at                          | DATETIME(3)?                                                        | Set while WAITING                                                    |
| cancel_requested_at                | DATETIME(3)?                                                        |                                                                      |
| event_seq                          | INT                                                                 | Last real-time event sequence number (R11)                           |
| error_code                         | VARCHAR(64)?                                                        |                                                                      |
| error_message                      | VARCHAR(1000)?                                                      | Redacted                                                             |
| queued_at, started_at, finished_at | DATETIME(3)?                                                        |                                                                      |
| duration_ms                        | INT?                                                                |                                                                      |
| created_at, updated_at             | DATETIME(3)                                                         |                                                                      |

Constraints and indexes:

- UQ (workflow_id, dedupe_key): stops duplicate webhook and schedule executions. MySQL allows many NULLs, so normal runs are unaffected.
- IX (workspace_id, created_at): execution history page.
- IX (workspace_id, status, created_at): filter by status.
- IX (workflow_id, created_at): history of one workflow.
- IX (status, resume_at): reconciliation of waiting and stuck executions (R4).
- IX (retry_of_id).

### 8.2 `node_executions`

One row per node per execution. Node-level retries increase `attempt` on the same row; each attempt is visible in the logs.

| Column                  | Type                                                                 | Notes                                                         |
| ----------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------- |
| id                      | CHAR(36)                                                             | PK                                                            |
| execution_id            | CHAR(36)                                                             | FK → executions, CASCADE                                      |
| node_id                 | VARCHAR(64)                                                          | Graph node ID                                                 |
| node_type               | VARCHAR(64)                                                          | e.g. `httpRequest`                                            |
| status                  | ENUM(PENDING, RUNNING, WAITING, SUCCESS, FAILED, SKIPPED, CANCELLED) | Claimed with a conditional update (ADR-0002)                  |
| attempt                 | TINYINT                                                              |                                                               |
| output                  | JSON?                                                                | Output items, redacted, capped at 1 MB (R9)                   |
| output_truncated        | BOOLEAN                                                              |                                                               |
| output_branch           | VARCHAR(64)?                                                         | Output handle taken (`true`, `false`, switch case)            |
| error                   | JSON?                                                                | `{ code, message, details }`, redacted                        |
| copied_from_id          | CHAR(36)?                                                            | FK → node_executions, SET NULL. Retries copy successful nodes |
| started_at, finished_at | DATETIME(3)?                                                         |                                                               |
| duration_ms             | INT?                                                                 |                                                               |
| created_at, updated_at  | DATETIME(3)                                                          |                                                               |

Constraints: UQ (execution_id, node_id).

Node **inputs are not stored**: a node's input is the output of its upstream nodes, which is already saved. The details page derives it. This roughly halves execution storage.

### 8.3 `execution_logs`

| Column       | Type                           | Notes                                     |
| ------------ | ------------------------------ | ----------------------------------------- |
| id           | BIGINT AUTO_INCREMENT          | PK. Gives natural ordering                |
| execution_id | CHAR(36)                       | FK → executions, CASCADE                  |
| node_id      | VARCHAR(64)?                   | Null for execution-level messages         |
| level        | ENUM(DEBUG, INFO, WARN, ERROR) |                                           |
| message      | VARCHAR(2000)                  | Redacted                                  |
| data         | JSON?                          | Small structured context, capped at 16 KB |
| created_at   | DATETIME(3)                    |                                           |

Indexes: IX (execution_id, id). Maximum 1,000 log rows per execution; after that one final "log limit reached" row is written.

### 8.4 Implementation notes (Phase 8)

Columns added while building the worker, because the engine needs them to resume from saved state:

- `executions.active_ms` (INT): running time used so far, not counting waits, for the 1-hour budget.
- `node_executions.branches` (JSON): every output handle a node activated. `output_branch` keeps the first one for display.
- `node_executions.variables` (JSON): `$vars` additions from Set Variables.
- `node_executions.resume_state` (JSON): state a waiting node gets back when it resumes.

BullMQ job IDs use `-` instead of `:` (BullMQ 6 refuses `:` in custom IDs): `exec-{id}`, `exec-{id}-resume-{n}`. A truncated output (over 1 MB) is stored as `{ truncated: true, preview }`; a node after it that resumes from saved state sees that preview.

---

## 9. Audit

### 9.1 `audit_logs`

| Column        | Type                  | Notes                                                                                             |
| ------------- | --------------------- | ------------------------------------------------------------------------------------------------- |
| id            | BIGINT AUTO_INCREMENT | PK                                                                                                |
| workspace_id  | CHAR(36)?             | FK → workspaces, CASCADE. Null for account-level events (login, password change)                  |
| actor_user_id | CHAR(36)?             | FK → users, SET NULL                                                                              |
| action        | VARCHAR(64)           | Dotted name: `auth.login`, `member.role_changed`, `credential.updated`, `workflow.published`, ... |
| target_type   | VARCHAR(32)?          | `workflow`, `credential`, `member`, ...                                                           |
| target_id     | CHAR(36)?             |                                                                                                   |
| metadata      | JSON?                 | Before/after values where useful; never secrets                                                   |
| ip_address    | VARCHAR(45)?          |                                                                                                   |
| user_agent    | VARCHAR(255)?         |                                                                                                   |
| created_at    | DATETIME(3)           |                                                                                                   |

Indexes: IX (workspace_id, created_at), IX (actor_user_id, created_at), IX (target_type, target_id).

Audit rows are append-only: the application has no update or delete path for them.

---

## 10. Retention and Cleanup

Run daily by the worker `maintenance` queue (R9):

| Data                                                   | Kept for                             |
| ------------------------------------------------------ | ------------------------------------ |
| Executions (with node executions and logs, by CASCADE) | 30 days (`EXECUTION_RETENTION_DAYS`) |
| Expired or used refresh and user tokens                | 7 days after expiry                  |
| Expired invitations                                    | 30 days                              |
| Audit logs                                             | 365 days (`AUDIT_RETENTION_DAYS`)    |

Deletes run in batches of 1,000 rows to avoid long locks.

---

## 11. Size Limits

| Item               | Limit                                    |
| ------------------ | ---------------------------------------- |
| Graph              | 200 nodes, 2 MB JSON                     |
| Trigger data       | 256 KB                                   |
| Node output        | 1 MB (truncated and flagged beyond that) |
| Log message / data | 2,000 chars / 16 KB                      |
| Logs per execution | 1,000                                    |

MySQL `max_allowed_packet` is set to 16 MB, well above these limits.

---

## 12. Key Design Decisions

1. **The graph is a JSON document, not node and edge tables** (ADR-0003). Trigger nodes are the only part extracted into tables, because webhooks are looked up by URL and schedules are reconciled by query.
2. **`workspace_id` is copied onto `executions`, `webhook_endpoints` and `scheduled_triggers`.** Every scoped query filters by workspace without a join, which makes the cross-workspace checks (R8) simple and fast.
3. **One deduplication mechanism.** `executions.dedupe_key` with a unique constraint covers webhook idempotency keys and duplicate schedule fires, instead of separate tables.
4. **Execution state is designed for claiming.** Status columns with conditional updates and the `(execution_id, node_id)` unique key make at-least-once delivery safe (ADR-0002).
5. **Roles are an enum and permissions are code.** Four fixed roles do not need role and permission tables.
6. **Separate public webhook ID.** Exposing UUIDv7 primary keys in public URLs would leak creation time and make IDs easier to guess.
7. **Node inputs are derived, not stored**, to limit storage growth.
