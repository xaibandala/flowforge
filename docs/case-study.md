# Case Study: The Engine and the Security Design

FlowForge lets people run their own automation on a shared server. Two problems shaped most of the design: runs must finish correctly when workers crash, queues repeat jobs or Redis loses data, and user input (graphs, expressions, URLs, credentials) must never reach places it can harm. This page explains the main choices and what proves them. Details are in the linked documents.

## 1. Running workflows reliably

### The problem

BullMQ, like every practical queue, delivers jobs at least once. A worker can stall, crash between two nodes, or pick up a job another worker already started. A Delay node can pause a run for days. If the queue were the record of what happened, any of these would run a node twice (sending an email twice) or lose a run.

### The decision: MySQL owns the state, the queue only says "look at execution X"

([ADR-0002](architecture/decisions/0002-database-is-execution-source-of-truth.md))

- A trigger inserts an `executions` row first, then adds a job whose ID is the execution ID, so the same execution cannot be queued twice.
- A worker **claims** the execution with a conditional update (`QUEUED|WAITING → RUNNING`). If the update changes no row, another worker has it, and the job ends.
- Before each node runs, the node row is claimed the same way. Its result is saved before the next node starts. A node already `SUCCESS` is never run again; its stored output is reused.
- So the run loop is a pure function of the stored state: after a crash, the same function continues where it stopped.

Building it showed two gaps in the plan ([ADR-0006](architecture/decisions/0006-engine-recovery-rules.md)). A node left `RUNNING` by a crash would have been skipped forever, and a retry that copied `SKIPPED` nodes would stop at the same failure. The fixes are to reclaim `RUNNING` nodes, because only one worker can hold an execution, and to copy only `SUCCESS` nodes into a retry, recomputing skips from their outputs.

### Waiting without holding a worker

A Delay saves the node as `WAITING`, sets `resumeAt` on the execution and schedules a delayed job, then returns. The worker slot is free at once. If Redis is lost, a reconciliation job (every few minutes) finds executions that are `QUEUED` without a job, `WAITING` past `resumeAt`, or `RUNNING` with no live worker, and queues them again. Queuing twice is harmless because of the claims above.

### Schedules that fire once

Each schedule row's ID is also its BullMQ job scheduler ID, and the API syncs schedulers inside the same transaction that publishes or activates a workflow. Each occurrence creates its execution with a dedupe key (`sch:{id}:{time}`) under a unique index, so two workers that both see the tick create one run. A test runs two worker instances against the same schedule and counts the executions.

### Keeping the engine testable

The engine is plain TypeScript in `packages/workflow-core`, with ports for storage, events, clock, node registry and scheduling ([ADR-0004](architecture/decisions/0004-framework-free-engine.md)). In-memory adapters make every rule testable in milliseconds: skip propagation down untaken branches, merge modes, error routing, retries with backoff, timeouts, cancellation, pause and resume, and crash recovery. The package has a 90 % line and branch coverage gate. The API uses the same package to validate graphs, so "valid in the editor" and "runnable in the worker" cannot drift apart.

### Real-time without trusting events

The worker emits events to Socket.IO rooms through Redis after each save ([ADR-0007](architecture/decisions/0007-realtime-through-redis-emitter.md)). Events carry a sequence number; the browser loads a REST snapshot that includes the last number and applies only newer events. A missed event costs one reload, never a wrong status.

## 2. Keeping user input contained

### Expressions without `eval`

Users write `{{ $input.body.total > 100 }}` in node settings, and the server evaluates it. Using `eval`, `Function` or a `vm` sandbox would turn a typo field into remote code execution. FlowForge has its own small parser and evaluator ([execution-engine.md §5.4](engine/execution-engine.md)): paths, literals, operators and a whitelist of pure functions. Paths read only own properties, and `__proto__`, `prototype` and `constructor` are rejected when parsing. Length, depth, step and result-size limits stop expensive expressions. Credentials are not in the expression context at all. Tests feed known attack strings to the parser.

### HTTP requests that cannot reach inside

The HTTP Request node lets users choose URLs, which invites SSRF: `http://169.254.169.254/` for cloud keys, `http://localhost:6379/` for Redis, or a public name that resolves to a private address. Checking the hostname is not enough, because of DNS rebinding, IPv6-mapped addresses, decimal IPs and redirects. The client resolves the name itself, refuses the request if any address is private, loopback, link-local or metadata, and then connects to that exact checked address while keeping the original `Host` and TLS name. Every redirect goes through the same check, credentials are dropped when a redirect changes origin, and time and size limits apply. SMTP credentials go through the same address check. The tests use a fake resolver and a local server to cover each bypass technique without network access ([security.md](security/security.md)).

### Credentials that never come back out

([ADR-0008](architecture/decisions/0008-credential-encryption-and-redaction.md))

- Values are encrypted with AES-256-GCM and a key version before they reach the database. A re-encryption command rotates keys without downtime.
- The API never returns them. The edit form shows which fields are set and sends only the ones you change.
- Only the worker decrypts, and only for a node of the same workspace.
- The worker registers each secret, in the forms it may take once used (URL-encoded, JSON-escaped, Basic header), and redacts them from everything it stores or emits.

The claim "secrets never leak" is checked rather than asserted. An integration test runs a workflow that sends a known token to a server that echoes it back, and a mail node whose server quotes the password. It then reads every row of that execution and every Redis key of the run, and expects the values to be absent.

### Tenants that cannot see each other

Every workspace resource lives under `/workspaces/:id/...`. A guard checks membership and role, and every query filters by workspace as well as by ID. Socket rooms repeat the checks on join, and removing a member closes their rooms at once. An integration test calls every workspace endpoint as an outsider and expects 404, so the existence of a resource is not revealed.

### Accounts and the public demo

Passwords use Argon2id. Access tokens live 15 minutes in memory. Refresh tokens rotate on every use, are stored hashed and grouped in families, and reusing one revokes the family. Sign-in locks for 15 minutes after 10 failures for an email, whether or not the account exists. For the public demo, `DEMO_MODE` restricts HTTP requests to an allowlist, sends all workflow mail to a private Mailpit, and caps executions per workspace per day.

## 3. What I would do next

- An idempotency header on HTTP requests derived from the node execution ID, so receivers can drop the duplicate call a crash mid-request can cause (risk R2, accepted for now).
- Per-workspace concurrency limits, so one busy workspace cannot fill every worker slot.
- A browser smoke test before releases, to catch problems component and integration tests cannot see ([ADR-0009](architecture/decisions/0009-no-browser-e2e-tests.md)).
