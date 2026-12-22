# FlowForge

A visual workflow automation platform in the spirit of n8n, Zapier and Make. You connect nodes on a canvas, publish the workflow, and FlowForge runs it from a button, a signed webhook or a cron schedule, in background workers, while you watch each node finish live.

> **Status: complete (Phases 1–16).** The public demo needs a server; the deploy pipeline and guide are ready ([deployment.md](docs/deployment/deployment.md)). Progress log: [progress.md](docs/development/progress.md).

**Demo:** not hosted yet. Locally, `pnpm db:seed` creates a demo account (`demo@flowforge.local` / `flowforge demo 2026`) with three sample workflows, plus dummy teammates, tags, credentials, workflows and 30 days of run history (skip that part with `SEED_DEMO_DATA=false`).

## What it does

- **Visual editor**: React Flow canvas, node palette, configuration forms, undo/redo, auto-layout, validation shown on the nodes, live node status while a run is going.
- **Workflows**: drafts with optimistic concurrency, immutable published versions, restore, tags, duplicate, archive.
- **Triggers**: manual and test runs; webhooks with HMAC signatures, a replay window and idempotency keys; cron schedules with time zones that fire once per occurrence even with several workers.
- **14 node types**: HTTP Request (SSRF-safe, optional auth credential), Send Email, Transform Data, IF/ELSE, Switch, Merge, Delay, Set Variables, JSON Parser, Log, Error Handler and the three triggers.
- **Execution engine**: DAG execution with branching and skip propagation, merges, `{{ }}` expressions in a sandboxed language, retries with backoff, timeouts, cancellation, error branches, and runs that pause (Delay) and resume in another worker.
- **Monitoring**: Socket.IO updates for the canvas, history, details and logs; execution history with filters; node input and output; retry from the failed node; a dashboard with run statistics.
- **Credentials**: SMTP, HTTP Basic, Bearer and API key header. Encrypted with versioned keys, decrypted only in the worker, never returned by the API, and redacted from stored outputs, logs and events.
- **Teams**: workspaces, invitations, four roles (Owner, Admin, Editor, Viewer), audit log.

## Screenshots

Taken from a local run with the seeded dummy data (`pnpm db:seed`), dark theme unless noted.

![Dashboard with 30 days of runs](docs/images/screenshots/dashboard-dark.png)

| Workflows                                                                                                | Workflow details                                                                                                |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| <img src="docs/images/screenshots/workflows.png" alt="Workflows list with status and tags" />            | <img src="docs/images/screenshots/workflow-details.png" alt="Workflow details with overview and actions" />     |
| **Visual editor**                                                                                        | **Execution details**                                                                                           |
| <img src="docs/images/screenshots/editor.png" alt="Editor with node palette, canvas and config panel" /> | <img src="docs/images/screenshots/execution-details.png" alt="A failed run with node statuses on the canvas" /> |
| **Executions**                                                                                           | **Credentials**                                                                                                 |
| <img src="docs/images/screenshots/executions.png" alt="Execution history with filters" />                | <img src="docs/images/screenshots/credentials.png" alt="Encrypted credentials and integrations" />              |
| **Settings**                                                                                             | **Sign in**                                                                                                     |
| <img src="docs/images/screenshots/settings.png" alt="Profile, workspace and members settings" />         | <img src="docs/images/screenshots/sign-in.png" alt="Sign-in page" />                                            |
| **Light theme**                                                                                          |                                                                                                                 |
| <img src="docs/images/screenshots/dashboard-light.png" alt="Dashboard in the light theme" />             |                                                                                                                 |

## Screenshots

Taken from a local run with the seeded dummy data (`pnpm db:seed`), dark theme unless noted.

![Dashboard with 30 days of runs](docs/images/screenshots/dashboard-dark.png)

| Workflows                                                                                                | Workflow details                                                                                                |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| <img src="docs/images/screenshots/workflows.png" alt="Workflows list with status and tags" />            | <img src="docs/images/screenshots/workflow-details.png" alt="Workflow details with overview and actions" />     |
| **Visual editor**                                                                                        | **Execution details**                                                                                           |
| <img src="docs/images/screenshots/editor.png" alt="Editor with node palette, canvas and config panel" /> | <img src="docs/images/screenshots/execution-details.png" alt="A failed run with node statuses on the canvas" /> |
| **Executions**                                                                                           | **Credentials**                                                                                                 |
| <img src="docs/images/screenshots/executions.png" alt="Execution history with filters" />                | <img src="docs/images/screenshots/credentials.png" alt="Encrypted credentials and integrations" />              |
| **Settings**                                                                                             | **Sign in**                                                                                                     |
| <img src="docs/images/screenshots/settings.png" alt="Profile, workspace and members settings" />         | <img src="docs/images/screenshots/sign-in.png" alt="Sign-in page" />                                            |
| **Light theme**                                                                                          |                                                                                                                 |
| <img src="docs/images/screenshots/dashboard-light.png" alt="Dashboard in the light theme" />             |                                                                                                                 |

## Architecture

A modular monolith in a pnpm monorepo: one API, one worker type, one SPA, and shared packages. MySQL is the source of truth; Redis only carries queues, rate limits and events, and can be rebuilt.

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -- REST /api/v1 --> API
  B <-- Socket.IO --> API
  H[Webhook caller] -- signed POST --> API
  subgraph Server
    API[api<br/>NestJS] -- add job --> R[(Redis<br/>BullMQ)]
    R -- job --> W[worker<br/>engine + nodes]
    W -- events --> R
    R -- Redis adapter --> API
    API --> DB[(MySQL)]
    W --> DB
  end
  W -- HTTP, SMTP --> X[External services]
```

How a run flows:

1. A trigger creates an `executions` row (`QUEUED`) and adds a BullMQ job whose ID is the execution ID.
2. A worker claims the execution in MySQL, loads the published graph version and runs nodes in dependency order. Each node's result is saved before the next one starts.
3. After each save the worker emits an event; the API's Socket.IO rooms forward it to members of that workspace. Clients apply events in sequence order on top of a REST snapshot.
4. A Delay saves the run as `WAITING` and schedules a delayed job. A reconciliation job requeues anything Redis lost.

```
apps/
  web/        React 19, Vite, React Flow, TanStack Query, Zustand, MUI
  api/        NestJS 12: REST, auth, Socket.IO gateway, webhook intake
  worker/     NestJS application context: BullMQ consumers, engine adapters, SSRF-safe HTTP, mailer
packages/
  workflow-core/  framework-free engine, validator, expression language (90 % coverage gate)
  nodes/          node and credential type definitions (shared with the web) and executors
  node-sdk/       executor contract: context, errors, HTTP client, mailer, credential resolver
  shared-types/   Zod schemas and DTOs used by web, api and worker
  database/       Prisma schema, migrations, client
  server-common/  environment, logger, queues, encryption
```

More: [system architecture](docs/architecture/system-architecture.md), [execution engine](docs/engine/execution-engine.md), [database schema](docs/database/schema.md), [API specification](docs/api/api-specification.md), [all documentation](docs/README.md).

## Key decisions

| Decision                                                | Why                                                                                                   | Record                                                                                |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Modular monolith, not microservices                     | One developer; clear module boundaries without distributed-system cost                                | [ADR-0001](docs/architecture/decisions/0001-modular-monolith.md)                      |
| MySQL, not the queue, owns execution state              | BullMQ delivers at least once; conditional claims make duplicates harmless and Redis loss recoverable | [ADR-0002](docs/architecture/decisions/0002-database-is-execution-source-of-truth.md) |
| Graph stored as versioned JSON                          | Read whole, never queried inside; published versions are immutable                                    | [ADR-0003](docs/architecture/decisions/0003-graph-stored-as-json.md)                  |
| Engine with no framework dependency                     | Exhaustively unit-tested; the same code validates in the API and runs in the worker                   | [ADR-0004](docs/architecture/decisions/0004-framework-free-engine.md)                 |
| Own expression parser, no `eval`                        | User input evaluated on the server must never reach JavaScript                                        | [execution-engine.md §5.4](docs/engine/execution-engine.md)                           |
| Worker publishes events through a Redis emitter         | The worker needs no socket server; the API stays the only endpoint clients talk to                    | [ADR-0007](docs/architecture/decisions/0007-realtime-through-redis-emitter.md)        |
| Versioned credential encryption, worker-only decryption | Secrets never pass through the API after saving; keys can rotate                                      | [ADR-0008](docs/architecture/decisions/0008-credential-encryption-and-redaction.md)   |
| No browser end-to-end suite                             | Flows are covered by component and real-infrastructure integration tests instead                      | [ADR-0009](docs/architecture/decisions/0009-no-browser-e2e-tests.md)                  |

The engine and security design is written up in the [case study](docs/case-study.md).

## Security

Every risk from the requirements analysis (R1–R20) has a mitigation and a test, or a recorded decision: [security.md](docs/security/security.md). Highlights:

- Argon2id passwords, 15-minute access tokens kept in memory, rotating refresh cookies with reuse detection, Origin checks, account lockout.
- Workspace membership checked on every route and socket room; other workspaces' resources answer 404.
- HTTP Request and SMTP resolve the host, refuse private and metadata addresses, and connect to the checked address; redirects are checked again.
- Credentials: AES-256-GCM with key versions and a re-encryption command, redaction, and a test that searches MySQL and Redis for a known secret after a run.
- Webhooks: HMAC with a replay window, per-endpoint rate limits, body limits. `DEMO_MODE` adds a host allowlist, a mail sandbox and daily quotas.

## Testing

Close to 500 automated tests: unit tests for the engine and nodes, React component tests, and API and worker integration tests against real MySQL and Redis. CI gates coverage (engine 90 %, backend 80 %, web 60 %) and runs `pnpm audit` for high and critical findings. See [testing strategy](docs/testing/testing-strategy.md).

## Run it locally

Needs Node.js 22, pnpm through Corepack, and Docker. About 10 minutes, mostly installing.

```bash
corepack enable
pnpm install
cp .env.example .env
docker compose up -d --wait     # MySQL, Redis, Mailpit
pnpm db:deploy                  # migrations
pnpm build && pnpm db:seed      # demo account and sample workflows (optional)
pnpm dev                        # web, api and worker in watch mode
```

Open http://localhost:5173 and sign in as `demo@flowforge.local` / `flowforge demo 2026`, or register (verification mail appears in Mailpit at http://localhost:8025). Full guide: [setup.md](docs/development/setup.md).

```bash
pnpm test                 # unit and component tests
pnpm test:integration     # API and worker against real MySQL and Redis
pnpm lint && pnpm typecheck
```

## Deploy

One VPS with Docker Compose: Caddy (HTTPS), api, worker, MySQL, Redis, a mail sandbox and daily backups, all running as non-root. After CI passes on `main`, the Deploy workflow builds the images, pushes them to GHCR and rolls them out over SSH. See [deployment.md](docs/deployment/deployment.md).

## Tech stack

| Area           | Technologies                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Frontend       | React 19, TypeScript, Vite, React Flow, MUI (Material UI), Zustand, TanStack Query, React Hook Form, Zod, Socket.IO client, Recharts |
| Backend        | Node.js 22, NestJS 12, Prisma 7, MySQL 8.4, Redis 7, BullMQ, Socket.IO, Pino, Argon2, nodemailer                                     |
| Infrastructure | Docker, Docker Compose, Caddy, GitHub Actions, GHCR, pnpm workspaces                                                                 |
| Testing        | Vitest, React Testing Library, Supertest                                                                                             |
