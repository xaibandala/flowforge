# System Architecture

Status: STEP 2 of the planning phase. Builds on [requirements-analysis.md](requirements-analysis.md); risk IDs (R1 to R20) refer to that document.

---

## 1. Architectural Style

FlowForge is a **modular monolith** split into three deployable processes that share code through workspace packages:

| Process  | Role                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------- |
| `web`    | React single-page app, served as static files                                                                  |
| `api`    | NestJS HTTP API and Socket.IO gateway. Handles every user request, never runs workflow nodes                   |
| `worker` | NestJS application context (no HTTP server). Runs workflow executions, scheduled triggers and maintenance jobs |

All three are one codebase and one database. The API and worker are split because they scale and fail differently: a slow workflow must never slow down the API, and the worker can be scaled to more instances on its own. Microservices are not used (see [ADR-0001](decisions/0001-modular-monolith.md)).

---

## 2. Component Overview

```mermaid
flowchart LR
    subgraph Client
        WEB[React App<br/>React Flow editor]
    end

    subgraph API["api process (NestJS)"]
        REST[REST Controllers]
        GW[Realtime Gateway<br/>Socket.IO]
        SCHED[Schedule Registrar]
    end

    subgraph WORKER["worker process (NestJS context)"]
        EXP[Execution Processor]
        TRP[Trigger Processor]
        MNT[Maintenance Processor]
        ENG[Workflow Engine<br/>workflow-core]
        REG[Node Registry<br/>built-in nodes]
    end

    DB[(MySQL)]
    RD[(Redis)]
    EXT[External services<br/>HTTP APIs, SMTP]

    WEB -- HTTPS REST --> REST
    WEB <-- WebSocket --> GW
    REST --> DB
    REST -- enqueue jobs --> RD
    SCHED -- job schedulers --> RD
    RD -- jobs --> EXP
    RD -- jobs --> TRP
    RD -- jobs --> MNT
    EXP --> ENG --> REG --> EXT
    EXP --> DB
    TRP --> DB
    MNT --> DB
    EXP -- events --> RD -- events --> GW
```

### 2.1 Responsibilities

| #   | Component                         | Lives in                                                                       | Responsibility                                                                                                                                                                                                                                                  |
| --- | --------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **React Frontend**                | `apps/web`                                                                     | UI only: editor, dashboards, forms. Builds and edits the graph JSON, shows execution state. Never runs workflow logic.                                                                                                                                          |
| 2   | **NestJS Backend API**            | `apps/api`                                                                     | Authentication, authorization, workspaces, workflow CRUD and versioning, credentials (encrypts on write), webhook intake, creating executions and queueing them. Validates every graph on save and publish.                                                     |
| 3   | **Workflow Execution Engine**     | `packages/workflow-core`                                                       | Pure TypeScript, no NestJS, Redis or Prisma. Graph validation, execution planning, expression evaluation, running nodes in order, branching, skip and merge rules, wait and resume. Talks to the outside through interfaces (ports) that the worker implements. |
| 4   | **Workflow Scheduler**            | `apps/api` (registrar), `apps/worker` (processor)                              | The API registers a BullMQ job scheduler per active schedule trigger when a workflow is activated or published, and removes it on deactivation. When a schedule fires, the worker turns it into an execution.                                                   |
| 5   | **BullMQ Queue System**           | Redis                                                                          | Delivers work to workers with retries, backoff, priorities and delays. It is a delivery mechanism only; execution state lives in MySQL (R2).                                                                                                                    |
| 6   | **Background Worker**             | `apps/worker`                                                                  | Consumes queues, loads executions from MySQL, runs the engine, saves node results, decrypts credentials just in time, publishes progress events.                                                                                                                |
| 7   | **MySQL**                         | infrastructure                                                                 | Source of truth for users, workspaces, workflows, versions, executions, node results, credentials (encrypted), audit logs.                                                                                                                                      |
| 8   | **Redis**                         | infrastructure                                                                 | BullMQ queues, Socket.IO event fan-out, rate-limit counters, cancel signals. Treated as rebuildable: losing Redis delays work but never loses executions (R4).                                                                                                  |
| 9   | **Real-Time Monitoring Gateway**  | `apps/api`                                                                     | Socket.IO server. Authenticates sockets with the access token, lets clients join workspace and execution rooms after an access check, forwards worker events.                                                                                                   |
| 10  | **Integration and Node Registry** | `packages/nodes` (definitions and executors), `packages/node-sdk` (interfaces) | Each node type is a self-contained module: metadata, config schema, input and output schemas, credential type, executor. The engine looks nodes up by type; it has no node-specific code.                                                                       |

---

## 3. Queues

| Queue         | Producer              | Job ID                                                                 | Purpose                                                |
| ------------- | --------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------ |
| `executions`  | API, worker           | `exec:{executionId}` (start), `exec:{executionId}:resume:{n}` (resume) | Start or resume one execution                          |
| `triggers`    | BullMQ job schedulers | `sched:{triggerId}:{fireTime}`                                         | A scheduled trigger fired; worker creates an execution |
| `maintenance` | Worker (repeatable)   | fixed per task                                                         | Reconciliation (R4, R12) and retention cleanup (R9)    |

- **Priorities:** manual and test runs > webhooks > schedules, so an interactive user is never stuck behind a backlog.
- **Retries:** queue-level retries cover infrastructure failures (worker crash, database unavailable) with exponential backoff. Node-level retries (a failing HTTP call) are handled inside the engine and configured per node, so they do not re-run the whole job.
- **Timeouts:** per-node and per-execution limits are enforced by the engine with `AbortSignal` (R17). The BullMQ lock duration is longer than the node timeout so a slow node is not treated as a stalled job.

---

## 4. Key Flows

### 4.1 Manual execution

```mermaid
sequenceDiagram
    participant U as Web
    participant A as API
    participant D as MySQL
    participant Q as Redis/BullMQ
    participant W as Worker

    U->>A: POST /workspaces/:ws/workflows/:id/execute
    A->>A: Check role (Editor or above)
    A->>D: Insert Execution (QUEUED, versionId or draft snapshot)
    A->>Q: Add job exec:{id} (priority high)
    A-->>U: 202 { executionId }
    U->>A: Socket join room execution:{id}
    Q->>W: Deliver job
    W->>D: Claim: UPDATE status RUNNING WHERE status QUEUED
    loop each ready node
        W->>D: Claim NodeExecution, run node, save output
        W->>Q: Publish node event
        Q->>A: Event
        A->>U: node:updated
    end
    W->>D: Execution SUCCESS / FAILED
    W->>Q: Publish execution:finished
```

If adding the job fails after the database insert, the execution stays `QUEUED` with no job. The reconciliation task finds it and queues it again, so nothing is lost.

### 4.2 Webhook trigger

1. `POST /api/v1/webhooks/:webhookId` hits the API with the raw body kept.
2. Look up the webhook endpoint; it must belong to an active workflow.
3. Check the body size, the per-webhook rate limit, the HMAC signature and timestamp (R13).
4. If an idempotency key is sent, a unique `(webhookId, idempotencyKey)` constraint prevents a second execution.
5. Create the execution against the **published** version, queue it, return `202 Accepted`.

### 4.3 Scheduled trigger

1. On activate or publish, the API calls `upsertJobScheduler(triggerId, { pattern, tz })`. On deactivate it removes it.
2. When it fires, BullMQ adds a job to `triggers`. The worker creates an execution; a unique `(triggerId, scheduledFor)` constraint prevents duplicates if the job is delivered twice.
3. On worker startup and every few minutes, reconciliation compares active schedule triggers in MySQL with job schedulers in Redis and fixes differences (R12).

### 4.4 Waiting and resuming (Delay node)

1. The engine reaches a Delay node and returns `WAIT { resumeAt }` instead of blocking.
2. The worker saves the execution as `WAITING` with `resumeAt` (all completed node outputs are already saved) and adds a delayed job `exec:{id}:resume:{n}`. The worker slot is now free.
3. When the job fires, a worker claims the execution (`WAITING` to `RUNNING`) and the engine continues from saved state without re-running completed nodes.
4. If Redis lost the delayed job, reconciliation finds `WAITING` executions past `resumeAt` and queues them again.

### 4.5 Cancellation

1. `POST .../executions/:id/cancel` sets `cancelRequestedAt` in MySQL and publishes a cancel message on Redis.
2. A `QUEUED` or `WAITING` execution is marked `CANCELLED` directly.
3. A `RUNNING` execution: the worker holding it aborts the current node's `AbortSignal`, marks remaining nodes `CANCELLED` and the execution `CANCELLED`. The worker also checks `cancelRequestedAt` between nodes in case the message was missed.

### 4.6 Retry

`POST .../executions/:id/retry` creates a new execution linked to the original (`retryOfId`), on the same workflow version. Nodes that succeeded in the original are copied with their outputs; execution continues from the failed node (R18).

### 4.7 Real-time events

- The worker publishes with the Socket.IO Redis emitter; the API uses the Socket.IO Redis adapter. No custom pub/sub code is needed, and multiple API instances work.
- Rooms: `workspace:{id}` (execution list and dashboard updates) and `execution:{id}` (node-by-node updates).
- Joining a room requires the same access check as the REST endpoint.
- Every event carries a per-execution sequence number. On connect or reconnect the client loads current state over REST, then applies only newer events (R11).

---

## 5. Engine Boundary (Ports and Adapters)

`workflow-core` exposes the engine and depends only on interfaces. The worker provides implementations.

```mermaid
flowchart LR
    subgraph core["packages/workflow-core"]
        E[Engine]
        V[Graph validator]
        X[Expression evaluator]
    end
    subgraph sdk["packages/node-sdk"]
        I[NodeDefinition / NodeExecutor<br/>NodeContext interfaces]
    end
    subgraph nodes["packages/nodes"]
        N[Built-in node definitions<br/>and executors]
    end
    subgraph worker["apps/worker"]
        P[ExecutionStore<br/>Prisma]
        H[Safe HTTP client<br/>SSRF guard]
        M[Mailer]
        C[Credential resolver<br/>decrypts]
        EV[Event publisher]
    end

    E --> I
    N --> I
    E --> X
    P -. implements .-> E
    EV -. implements .-> E
    H -. provided via NodeContext .-> N
    M -. provided via NodeContext .-> N
    C -. provided via NodeContext .-> N
```

- **Ports the engine needs:** `ExecutionStore` (load and save execution and node state, claim nodes), `EventPublisher`, `NodeRegistry`, `Clock`.
- **What a node receives (`NodeContext`):** resolved config (expressions already evaluated), input items, `AbortSignal`, logger, and capabilities: `http` (SSRF-safe client), `mail`, `credentials.get(id)`. Nodes never import Prisma, Redis or `fetch` directly, which keeps them testable and keeps security controls in one place (R5, R7).
- **Shared between API and web:** node _definitions_ (metadata and Zod config schemas) so the editor builds forms and the API validates graphs with the same rules. Node _executors_ are imported only by the worker.

---

## 6. API Module Layout (NestJS)

| Module              | Contents                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `AuthModule`        | Register, login, refresh rotation, email verification, password reset, JWT strategy         |
| `UsersModule`       | Profile, password change                                                                    |
| `WorkspacesModule`  | Workspaces, members, invitations, `WorkspaceAccessGuard` and role permission map            |
| `WorkflowsModule`   | Workflow CRUD, draft revision check (R14), validate, publish, versions, activate/deactivate |
| `TriggersModule`    | Webhook endpoints, webhook intake controller, schedule registrar                            |
| `ExecutionsModule`  | Create, list, details, logs, cancel, retry, queue producer                                  |
| `CredentialsModule` | Encrypted CRUD, credential type catalog                                                     |
| `NodeTypesModule`   | Node catalog endpoint                                                                       |
| `AuditModule`       | Audit log writer (used by other modules) and listing endpoint                               |
| `StatsModule`       | Dashboard statistics                                                                        |
| `RealtimeModule`    | Socket.IO gateway and room authorization                                                    |
| `HealthModule`      | Liveness and readiness (MySQL, Redis)                                                       |

Worker modules: `ExecutionProcessor`, `TriggerProcessor`, `MaintenanceProcessor`, and adapters (`PrismaExecutionStore`, `SafeHttpClient`, `Mailer`, `CredentialResolver`, `RedisEventPublisher`).

Shared server code (Prisma client, credential encryption, environment config schema, logger setup) lives in workspace packages, not copied between `api` and `worker`. The exact package split is defined in STEP 3.

---

## 7. Cross-Cutting Concerns

| Concern                   | Approach                                                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Configuration             | Environment variables validated by a Zod schema at startup; the process refuses to start with invalid config                                   |
| Validation                | Zod schemas from `shared-types` used by both web forms and API (`nestjs-zod`)                                                                  |
| Errors                    | One error response format: `{ error: { code, message, details?, requestId } }`. Domain errors map to HTTP status codes in one exception filter |
| Logging                   | Structured JSON logs (pino) with request ID and execution ID correlation, and redaction of secrets (R7)                                        |
| Security headers and CORS | Helmet, strict CORS allowlist from config                                                                                                      |
| Rate limiting             | NestJS throttler backed by Redis; stricter limits on auth and webhook routes                                                                   |
| Authorization             | `JwtAuthGuard` + `WorkspaceAccessGuard` + `@RequirePermission()` decorator using the code-level role map                                       |
| Audit                     | Explicit audit calls in services for security-relevant actions (login, member and role changes, credential changes, publish, activate)         |
| Queue monitoring          | Queue counts in workspace dashboard stats; Bull Board UI enabled only in development or behind an admin secret                                 |
| Health                    | `/health/live` and `/health/ready` for Docker health checks                                                                                    |

---

## 8. Deployment Topology

```mermaid
flowchart LR
    I((Internet)) --> C[Caddy<br/>TLS, reverse proxy]
    C -- "/" --> S[web static files]
    C -- "/api, /socket.io" --> A[api x1..n]
    A --> M[(MySQL)]
    A --> R[(Redis, AOF on)]
    W[worker x1..n] --> M
    W --> R
    W --> X[External HTTP / SMTP]
```

- One VPS running Docker Compose for the demo (decision in requirements analysis). Caddy provides automatic HTTPS.
- Workers are the only containers with outbound access to arbitrary internet hosts; in `DEMO_MODE` that access is limited further by the HTTP allowlist (R19).
- Database migrations run as a one-off step before new `api` and `worker` containers start.

---

## 9. Architecture Decision Records

| ADR                                                             | Decision                                                                     |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [0001](decisions/0001-modular-monolith.md)                      | Modular monolith with separate `api` and `worker` processes                  |
| [0002](decisions/0002-database-is-execution-source-of-truth.md) | MySQL is the source of truth for execution state; BullMQ only delivers work  |
| [0003](decisions/0003-graph-stored-as-json.md)                  | Workflow graphs stored as validated JSON documents                           |
| [0004](decisions/0004-framework-free-engine.md)                 | Execution engine is a framework-free package using ports and adapters        |
| [0005](decisions/0005-esm-and-vitest.md)                        | ES modules everywhere, NestJS 12, Vitest instead of Jest, TypeScript 6       |
| [0006](decisions/0006-engine-recovery-rules.md)                 | Engine reruns nodes left RUNNING by a crash; retries copy only SUCCESS nodes |
