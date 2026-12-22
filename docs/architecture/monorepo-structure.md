# Monorepo Structure

Status: STEP 3 of the planning phase. Implements the component split in [system-architecture.md](system-architecture.md).

---

## 1. Tooling Choices

| Concern                  | Choice                                                               | Reason                                                                                             |
| ------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Package manager          | pnpm workspaces, version pinned in `packageManager`                  | Required by spec; strict dependency isolation                                                      |
| Node.js                  | 22 LTS, pinned in `.nvmrc` and `engines`                             | Installed on the dev machine; LTS until 2027                                                       |
| Task running             | `pnpm -r` (topological order)                                        | Enough for 3 apps and 6 packages. Turborepo can be added later if build times hurt; not needed now |
| Module system            | ES modules everywhere ([ADR-0005](decisions/0005-esm-and-vitest.md)) | NestJS 12 is ESM-only; one module system removes R16                                               |
| TypeScript               | 6.0                                                                  | TypeScript 7 lacks the compiler API that ESLint, tsup and the Nest CLI need (ADR-0005)             |
| Shared package builds    | `tsup`, output ESM + type declarations                               | One build per package                                                                              |
| API / worker builds      | Nest CLI with the SWC builder (ESM output, decorator metadata)       | Fast builds, standard NestJS layout                                                                |
| Web build                | Vite                                                                 | Required by spec                                                                                   |
| Unit / integration tests | Vitest everywhere; `unplugin-swc` for NestJS tests                   | One runner for frontend, backend and packages; native ESM (ADR-0005)                               |
| Frontend component tests | Vitest + React Testing Library + jsdom                               | Same runner everywhere                                                                             |
| Database client          | Prisma 7 with the MariaDB driver adapter                             | Prisma 7 requires a driver adapter; this is the one it supports for MySQL                          |
| End-to-end tests         | Playwright in a top-level `e2e/` folder                              | Tests span the whole stack, not just `web`                                                         |
| Lint / format            | ESLint (flat config) + Prettier, shared from `packages/config`       | One style everywhere                                                                               |
| Routing (web)            | React Router                                                         | Not listed in the spec but a router is required; React Router is the most common choice            |

Package scope: `@flowforge/*`.

---

## 2. Folder Tree

```
flowforge/
├── apps/
│   ├── web/                        # React + Vite SPA
│   │   ├── src/
│   │   │   ├── app/                # Router, providers, layouts, error boundaries
│   │   │   ├── components/
│   │   │   │   ├── ui/             # Small helpers on top of MUI (skeletons)
│   │   │   │   ├── theme/          # MUI theme, light/dark mode provider and toggle
│   │   │   │   └── common/         # App-wide components (EmptyState, PageHeader, ...)
│   │   │   ├── features/           # One folder per feature area
│   │   │   │   ├── auth/
│   │   │   │   ├── workspaces/
│   │   │   │   ├── workflows/      # List, create, versions
│   │   │   │   ├── editor/         # React Flow canvas, node library, config panel, undo/redo store
│   │   │   │   ├── executions/     # History, details, live view
│   │   │   │   ├── credentials/
│   │   │   │   ├── integrations/
│   │   │   │   ├── dashboard/
│   │   │   │   ├── audit-logs/
│   │   │   │   └── settings/       # Profile, workspace settings, members
│   │   │   ├── lib/                # API client, query client, socket client, auth token store
│   │   │   └── main.tsx
│   │   ├── index.html
│   │   └── vite.config.ts
│   │
│   ├── api/                        # NestJS HTTP API + Socket.IO gateway
│   │   ├── src/
│   │   │   ├── common/             # Guards, decorators, filters, interceptors, pagination
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── users/
│   │   │   │   ├── workspaces/
│   │   │   │   ├── workflows/
│   │   │   │   ├── triggers/       # Webhook intake, schedule registrar
│   │   │   │   ├── executions/
│   │   │   │   ├── credentials/
│   │   │   │   ├── node-types/
│   │   │   │   ├── audit/
│   │   │   │   ├── stats/
│   │   │   │   ├── realtime/
│   │   │   │   └── health/
│   │   │   ├── app.module.ts
│   │   │   └── main.ts
│   │   └── test/                   # API integration tests (Supertest)
│   │
│   └── worker/                     # NestJS application context, no HTTP server
│       ├── src/
│       │   ├── processors/         # executions, triggers, maintenance
│       │   ├── adapters/           # PrismaExecutionStore, SafeHttpClient, Mailer,
│       │   │                       # CredentialResolver, RedisEventPublisher
│       │   ├── worker.module.ts
│       │   └── main.ts
│       └── test/                   # Queue and execution integration tests
│
├── packages/
│   ├── config/                     # tsconfig bases, ESLint and Prettier config
│   ├── shared-types/               # Zod schemas and inferred types shared by web, api, worker:
│   │                               # API request/response DTOs, enums, workflow graph schema,
│   │                               # error codes, socket event payloads, pagination
│   ├── node-sdk/                   # NodeDefinition, NodeExecutor, NodeContext interfaces,
│   │                               # defineNode() helper, credential type interfaces
│   ├── workflow-core/              # Engine, graph validator, execution planner,
│   │                               # expression parser/evaluator, in-memory test adapters
│   ├── nodes/                      # Built-in node types
│   │   └── src/
│   │       ├── definitions/        # Browser-safe: metadata + config schemas  -> "@flowforge/nodes"
│   │       └── executors/          # Worker only: execution logic           -> "@flowforge/nodes/executors"
│   ├── database/                   # Prisma schema, migrations, seed, generated client export
│   └── server-common/              # Server-only shared code: env config schema, logger factory,
│                                   # credential encryption, Redis connection, queue names and
│                                   # job payload types, permission map
│
├── e2e/                            # Playwright tests and fixtures
├── infrastructure/
│   ├── docker/                     # Dockerfiles (api, worker, web), Caddyfile
│   └── scripts/                    # DB wait, migration, seed helpers
├── docs/
│   ├── README.md
│   ├── architecture/               # System architecture, this file, requirements analysis
│   │   └── decisions/              # ADRs
│   ├── database/
│   ├── api/
│   ├── engine/                     # Execution engine design (STEP 5)
│   ├── features/
│   ├── development/                # Roadmap, progress, setup
│   ├── security/
│   ├── testing/
│   └── deployment/
├── .github/workflows/              # CI
├── docker-compose.yml              # Development services: MySQL, Redis, Mailpit
├── docker-compose.prod.yml         # Production stack: Caddy, web, api, worker, MySQL, Redis
├── .env.example
├── .editorconfig
├── .gitattributes                  # Force LF line endings
├── .nvmrc
├── package.json
├── pnpm-workspace.yaml
└── README.md
```

### Changes from the initial suggestion in development.md

| Change                                                                       | Reason                                                                                                         |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Added `packages/nodes`                                                       | Keeps `node-sdk` to interfaces only, and separates browser-safe node definitions from worker-only executors    |
| Added `packages/database`                                                    | The Prisma schema and client are used by both `api` and `worker`; one copy, one migration history              |
| Added `packages/server-common`                                               | Encryption, config, logging and queue contracts are needed by both server apps and must not run in the browser |
| Added top-level `e2e/`                                                       | End-to-end tests exercise web, api and worker together                                                         |
| Added `docs/engine/`, `docs/development/`, `docs/security/`, `docs/testing/` | Match the documentation list in development.md section 15                                                      |

---

## 3. Package Dependency Rules

```mermaid
flowchart BT
    ST[shared-types]
    SDK[node-sdk] --> ST
    CORE[workflow-core] --> SDK
    CORE --> ST
    NODES[nodes] --> SDK
    NODES --> ST
    DB[database]
    SC[server-common] --> ST

    WEB[apps/web] --> ST
    WEB --> CORE
    WEB --> NODES
    API[apps/api] --> CORE
    API --> NODES
    API --> DB
    API --> SC
    WORKER[apps/worker] --> CORE
    WORKER --> NODES
    WORKER --> DB
    WORKER --> SC
```

Rules (enforced with ESLint import restrictions):

1. Packages never import from `apps/*`.
2. No dependency cycles between packages.
3. `shared-types`, `node-sdk`, `workflow-core` and `nodes` (definitions entry) must be browser-safe: no Node.js built-ins, no Prisma, no Redis.
4. `apps/web` must not import `@flowforge/nodes/executors`, `database` or `server-common`.
5. Only `apps/worker` imports `@flowforge/nodes/executors`. The API uses node definitions only (for validation and the node catalog).
6. Feature folders in `apps/web` and modules in `apps/api` do not reach into each other's internals; they use exported public APIs.

---

## 4. Root Scripts

| Script                                                | Does                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `pnpm dev`                                            | Start Docker services check, build packages in watch mode, run web, api and worker in watch mode |
| `pnpm build`                                          | Build all packages and apps in dependency order                                                  |
| `pnpm test`                                           | Unit and integration tests in all packages and apps                                              |
| `pnpm test:e2e`                                       | Playwright tests against a running stack                                                         |
| `pnpm lint` / `pnpm format`                           | ESLint / Prettier                                                                                |
| `pnpm typecheck`                                      | `tsc --noEmit` across the workspace                                                              |
| `pnpm db:migrate` / `pnpm db:seed` / `pnpm db:studio` | Prisma commands through `@flowforge/database`                                                    |
