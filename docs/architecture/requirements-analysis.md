# Requirements Analysis and Architectural Risks

Status: STEP 1 of the planning phase. Source: [development.md](../../development.md).

This document summarizes what FlowForge must do, finds where the requirements are hard or risky, and records how each risk will be handled. Later design documents (architecture, schema, engine, API) must follow the mitigations listed here, or record a decision that changes them.

---

## 1. Requirements Summary

### 1.1 What the system is

A multi-tenant SaaS where users build workflows as directed acyclic graphs (DAGs) of nodes in a visual editor. The backend validates, versions, queues, executes and records each run. Workflows start manually, from a webhook, or on a schedule.

### 1.2 Functional areas

| Area                | Core requirements                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity            | Registration, email verification, login, refresh token rotation, password reset, profile                                                          |
| Tenancy             | Workspaces, members, invitations, fixed roles (Owner, Admin, Editor, Viewer), audit logs                                                          |
| Workflow management | CRUD, duplicate, tags/folders, search, draft and published versions, activate and deactivate                                                      |
| Editor              | React Flow canvas, node library, configuration forms, validation, undo/redo, auto-layout, live execution view                                     |
| Execution           | Graph validation, ordered execution, branching, merge, data passing with expressions, retries, timeouts, cancellation, pause and resume           |
| Triggers            | Manual, webhook (signed), schedule (cron)                                                                                                         |
| Nodes               | HTTP Request, Send Email, Log, Transform Data, IF/ELSE, Switch, Merge, Delay, Set Variables, JSON Parser, Error Handler (Database Query post-MVP) |
| Monitoring          | Execution history, node-level results, logs, real-time status, dashboard stats, queue monitoring                                                  |
| Credentials         | Encrypted storage, typed credential schemas, never exposed after saving                                                                           |

### 1.3 Quality requirements

- **Security:** SSRF protection, safe expression evaluation, encrypted secrets, workspace isolation, rate limiting, audit trail.
- **Reliability:** an execution survives a worker crash or restart and is never silently lost or run twice.
- **Maintainability:** new node types are added through the registry without changing the engine.
- **Testability:** the engine runs without NestJS, Redis or MySQL in unit tests.
- **Portfolio quality:** a polished UI, honest documentation, a working public demo.

---

## 2. Architectural Risks

Each risk has a likelihood (L) and impact (I) rating of High, Medium or Low, plus a planned mitigation.

### R1. Scope is too large for one developer (L: High, I: High)

The spec describes a product that real teams take years to build. The danger is ending with 16 half-finished phases instead of a working core.

**Mitigation**

- Define a strict MVP in STEP 8. The core flow (build, save, publish, run, watch, inspect history) must be complete before extra node types or polish.
- Build vertically: one working end-to-end path early (manual trigger → Log node → execution history), then widen.
- Mark everything outside the MVP clearly as post-MVP in the docs and README.

### R2. Duplicate side effects from at-least-once job delivery (L: High, I: High)

BullMQ guarantees at-least-once processing. If a worker stalls or crashes mid-job, the job is retried, and nodes that already ran (Send Email, HTTP POST) run again.

**Mitigation**

- The database is the source of truth for execution state, not the queue. The queue only says "work on execution X".
- Use the execution ID as the BullMQ job ID so the same execution cannot be queued twice.
- Each node run has its own `NodeExecution` row. Before running a node, the worker claims it with a conditional update (`UPDATE ... WHERE status = 'PENDING'`). If the row is already `SUCCESS`, the stored output is reused and the node is not run again.
- Document plainly that a node that crashed mid-call may have partially happened (true in every workflow tool). The HTTP Request node may send an idempotency key header derived from the node execution ID.

### R3. Execution engine semantics are underspecified (L: Medium, I: High)

Branching, skipped paths, merges, error handlers and pause/resume interact in subtle ways. Bugs here make the product feel broken.

**Mitigation**

- STEP 5 defines the algorithm formally before any code: readiness rule, skip propagation, merge modes, error routing, resume.
- `packages/workflow-core` is pure TypeScript with no framework dependency, so it can be tested exhaustively with fixture workflows.
- Golden test fixtures: a library of sample workflows with expected node statuses and outputs, run in CI.

### R4. Waiting and resuming executions (L: Medium, I: High)

Delay nodes must not keep a worker busy, and a delayed BullMQ job could be lost (for example if Redis data is flushed).

**Mitigation**

- When an execution waits, it is saved with status `WAITING` and a `resumeAt` timestamp in MySQL, then a delayed job is scheduled.
- A periodic reconciliation job finds executions that are `WAITING` past `resumeAt`, or `QUEUED`/`RUNNING` with no live job, and requeues them. Redis can be lost without losing executions.
- Redis runs with AOF persistence in Docker Compose.

### R5. SSRF through the HTTP Request node (L: High, I: High)

Users choose URLs. Naive checks on the hostname are bypassed with DNS rebinding, redirects, IPv6, decimal or octal IP formats, and `localhost` aliases. In a cloud deployment this can leak cloud metadata credentials.

**Mitigation**

- Resolve the hostname once, check every resolved address against blocked ranges (private, loopback, link-local, carrier-grade NAT, multicast, IPv4-mapped IPv6, `169.254.169.254` and similar), then connect to that exact checked IP (custom `lookup` on the HTTP agent).
- Follow redirects manually and run the same check on each hop, with a hop limit.
- Allow only `http` and `https`, and optionally only ports 80 and 443 in production.
- Enforce timeouts and a maximum response size.
- Dedicated unit tests for each bypass technique.

### R6. Unsafe expression evaluation (L: Medium, I: High)

`{{ ... }}` expressions are user input evaluated on the server. Using `eval`, `new Function` or `vm2` leads to remote code execution. Even a custom evaluator can be attacked through `__proto__`, `constructor` or very expensive expressions.

**Mitigation**

- Write a small parser for a restricted grammar: path access, literals, comparison and boolean operators, and a whitelist of pure helper functions.
- Block `__proto__`, `prototype` and `constructor` in paths, and only read own properties.
- Limit expression length, nesting depth and result size.
- Expressions can only reference upstream nodes; checked at save and publish time.
- Fuzz-style tests with known attack strings.

### R7. Credential and secret leakage (L: Medium, I: High)

Secrets can leak through API responses, execution outputs, logs, error messages or Redis job payloads.

**Mitigation**

- Encrypt credentials with AES-256-GCM using a master key from the environment. Store a key version with each credential so keys can be rotated.
- Credentials are decrypted only inside the worker, at the moment a node needs them. Job payloads contain only IDs.
- The API never returns secret values after saving, only metadata.
- A redaction step replaces known secret values in node outputs, logs and error messages before they are stored.
- Logger configuration redacts `authorization`, `password`, `token` and similar keys.

### R8. Cross-workspace data leaks (L: Medium, I: High)

The most common multi-tenant bug is an insecure direct object reference: fetching a record by ID without checking that it belongs to the caller's workspace.

**Mitigation**

- All workspace resources are routed under `/workspaces/:workspaceId/...`.
- A guard checks membership and role for every request. Data access always filters by both the resource ID and `workspaceId`.
- An integration test suite runs every endpoint as a member of a different workspace and expects 404.

### R9. Database growth from execution data (L: High, I: Medium)

Each execution stores input and output for every node. Busy schedules (every minute) or large HTTP responses fill MySQL quickly and slow down history pages.

**Mitigation**

- Cap stored node output size (for example 1 MB). Larger outputs are truncated and flagged.
- A configurable retention policy, with a scheduled pruning job (for example keep 30 days or N executions per workflow).
- Indexes designed for the main queries (by workspace and date, by workflow and status).
- A minimum schedule interval (for example 1 minute).

### R10. MySQL JSON limits (L: Medium, I: Medium)

JSON columns cannot be indexed directly, and large documents run into `max_allowed_packet`. The graph and node outputs are stored as JSON.

**Mitigation**

- Only store JSON for documents that are read whole (graph snapshots, node config, node outputs). Anything that must be filtered or sorted (status, timestamps, trigger type, workflow ID) is a normal column.
- Size caps from R9 keep documents bounded.

### R11. Real-time updates across processes (L: Medium, I: Medium)

Workers and the API are separate processes. Events can be missed (client disconnects) or arrive out of order.

**Mitigation**

- Workers publish events through Redis. The API gateway forwards them to rooms scoped to workspace and execution, after checking access when the client joins.
- Socket events are hints, not the source of truth. On connect or reconnect, the client fetches the current state from the REST API, then applies events with a sequence number and ignores stale ones.

### R12. Scheduler duplicates and drift (L: Medium, I: Medium)

Multiple instances can register the same schedule. Schedules in MySQL and BullMQ can drift apart. Time zones and daylight saving cause surprises.

**Mitigation**

- BullMQ job schedulers with deterministic IDs derived from the scheduled trigger ID.
- On startup and on each activate/deactivate/publish, reconcile BullMQ schedulers against the database.
- Store an IANA time zone on each schedule and validate cron expressions on save.

### R13. Webhook abuse (L: Medium, I: Medium)

Webhook URLs are public and can be flooded or replayed.

**Mitigation**

- Per-webhook rate limits and a request body size limit.
- HMAC signature verification over the raw body, with a timestamp header to reject replays (for example older than 5 minutes).
- Optional idempotency key header.
- Return `202 Accepted` after queueing, never wait for the run.

### R14. Concurrent editing of the same workflow (L: Medium, I: Medium)

Two editors (or two browser tabs) saving the same draft overwrite each other.

**Mitigation**

- Optimistic concurrency: the draft has a revision number, and a save with an outdated revision returns `409 Conflict`. The editor shows a reload prompt.
- Real-time collaborative editing is out of scope.

### R15. Authentication token handling (L: Medium, I: High)

Refresh token theft and reuse, and CSRF on cookie-based endpoints.

**Mitigation**

- Refresh tokens are rotated on every use and stored hashed, grouped in token families. Reusing an already-used token revokes the whole family (reuse detection).
- Access tokens live in memory only. The refresh cookie is httpOnly, Secure, SameSite=Strict and scoped to the auth path, plus an Origin check.
- Login, registration and password reset are rate-limited. Password reset responses do not reveal whether an email exists.

### R16. Monorepo build tooling (L: Medium, I: Medium)

NestJS builds to CommonJS by default, while some modern packages are ESM-only. Shared workspace packages must work in Vite (ESM), NestJS (CJS) and Jest. Prisma client generation adds another build step.

**Mitigation**

- Settle the module strategy and build tool for shared packages in Phase 1 (for example compile shared packages with `tsup` to both ESM and CJS), and prove it with a minimal shared import used by web, api and worker before writing features.
- **Resolved in Phase 1** by [ADR-0005](decisions/0005-esm-and-vitest.md): everything is ES modules (NestJS 12 is ESM-only) and Vitest replaces Jest, so shared packages need a single ESM build.
- Pin Node 22 LTS and the pnpm version in `package.json`.

### R17. Cancellation and timeouts of running nodes (L: Medium, I: Medium)

JavaScript cannot forcibly stop a running promise. A hanging HTTP call or a slow node blocks a worker slot.

**Mitigation**

- Every node receives an `AbortSignal`. The engine aborts it on timeout or cancel, and built-in nodes must respect it.
- A cancel request sets a flag in the database and publishes a cancel event. The worker checks between nodes and aborts the current node.
- Hard per-execution and per-node time limits.

### R18. Retry semantics are ambiguous (L: Medium, I: Low)

"Retry failed execution" can mean re-running everything, or continuing from the failed node.

**Mitigation**

- Decide in STEP 5. Proposed: a retry creates a new execution linked to the original, reuses outputs of nodes that succeeded, and runs again from the failed node, on the same workflow version.

### R19. Public demo abuse (L: High, I: Medium)

A public portfolio demo with open registration can be used to send spam emails, attack other sites through the HTTP node, or run up hosting costs.

**Mitigation**

- A `DEMO_MODE` setting: Send Email delivers only to a sandbox (Mailpit or a captured inbox), HTTP Request only to an allowlist of public test APIs, and tight execution quotas per workspace.
- Optional seeded demo account.

### R20. Integration test infrastructure (L: Medium, I: Medium)

API, queue and engine integration tests need real MySQL and Redis and can be slow or flaky.

**Mitigation**

- Run MySQL and Redis in Docker in CI (GitHub Actions service containers). Each test file uses its own database or truncates tables.
- Most engine logic is covered by fast unit tests in `workflow-core`. Integration tests cover the wiring.

---

## 3. Decisions on Open Questions

Approved by the project owner on 2026-12-11.

1. **Hosting target for the demo:** a single small VPS running Docker Compose.
2. **Registration:** open sign-up, with `DEMO_MODE` limits on the public demo.
3. **Execution retention:** 30 days (configurable).
4. **Transform Data language:** custom field mappings with the expression language for the MVP; JSONata is an optional later addition.
5. **Personal workspace:** every new user gets a personal workspace automatically.

---

## 4. Decisions This Analysis Feeds Into

| Later step              | Inputs from this document  |
| ----------------------- | -------------------------- |
| STEP 2 Architecture     | R2, R4, R11, R12, R16, R17 |
| STEP 4 Database         | R2, R7, R9, R10, R14, R15  |
| STEP 5 Execution engine | R2, R3, R4, R6, R17, R18   |
| STEP 6 API              | R8, R13, R14, R15          |
| STEP 8 MVP scope        | R1, R19                    |
| STEP 9 Dev setup        | R16, R20                   |
