# Progress Tracker

Updated after every phase and significant change (development.md §15).

## Current status

**Phase 1 complete (2026-12-12). Waiting for approval to start Phase 2.**

## Planning (STEPS 1–9)

All planning documents are done; see [docs/README.md](../README.md) for the list.

## Implementation phases

| Phase                               | Status      |
| ----------------------------------- | ----------- |
| 1 Project setup and architecture    | Done        |
| 2 Authentication and workspaces     | Not started |
| 3 Workflow CRUD                     | Not started |
| 4 Visual workflow builder           | Not started |
| 5 Workflow validation               | Not started |
| 6 Execution engine                  | Not started |
| 7 Node registry and executors       | Not started |
| 8 Background jobs                   | Not started |
| 9 Webhook triggers                  | Not started |
| 10 Scheduled workflows              | Not started |
| 11 History and real-time monitoring | Not started |
| 12 Credentials and integrations     | Not started |
| 13 Security hardening               | Not started |
| 14 Automated testing                | Not started |
| 15 Docker and deployment            | Not started |
| 16 Portfolio documentation          | Not started |

## Phase 1 summary

**Built**

- pnpm monorepo: 3 apps (`web`, `api`, `worker`) and 7 packages (`config`, `shared-types`, `node-sdk`, `workflow-core`, `nodes`, `database`, `server-common`). All ES modules.
- Shared config: TypeScript 6 bases, ESLint flat config with import-boundary rules, Prettier, EditorConfig, LF line endings.
- Docker Compose: MySQL 8.4 (plus `flowforge_test` database), Redis 7 with AOF, Mailpit; health checks; host ports configurable through `.env`.
- `server-common`: validated environment config, pino logger with secret redaction.
- `database`: Prisma 7 with the MariaDB driver adapter; MySQL 8 authentication handled.
- API: NestJS 12, `/health/live` and `/health/ready`, documented error format, request IDs, Helmet, CORS, Swagger at `/api/docs`, structured logs.
- Worker: NestJS application context that checks Redis at startup.
- Web: Vite, React 19, Tailwind 4, shadcn/ui setup, React Router, TanStack Query, light/dark theme, app shell, dashboard with live system status, 404 page.
- CI: GitHub Actions running lint, format check, typecheck, tests and build, with MySQL and Redis services.

**Verified**

- 39 tests pass: packages 18, API 11, worker 3, web 7. Lint, format check, typecheck and all builds pass locally with the same steps as CI.
- Against real containers: `/health/ready` returns 200 with MySQL and Redis up, 503 when either is stopped, and 200 again after restart.
- `pnpm dev` starts web (5173), api (3000) and worker; the web app reaches the API through the Vite proxy.

**Decisions**

- [ADR-0005](../architecture/decisions/0005-esm-and-vitest.md): ES modules everywhere, NestJS 12, Vitest instead of Jest, TypeScript 6.

**Deviations from the Phase 1 plan**

- No initial migration: Prisma cannot create an empty one. The first migration comes with the Phase 2 tables.
- Package placeholders (`node-sdk`, `workflow-core`, `nodes`) export only small constants until their phases.
- The CI workflow has not run yet; it runs on the first push.

## Open items

- Confirm CI passes on GitHub after the Phase 1 push.
- The first two commits still list a co-author; rewriting them is up to the repository owner.
- Phase 8: extract the infrastructure module duplicated between `api` and `worker` once both use Prisma and BullMQ.
