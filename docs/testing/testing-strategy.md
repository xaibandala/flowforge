# Testing Strategy

Started in Phase 1; completed in Phase 14. Runner: Vitest everywhere ([ADR-0005](../architecture/decisions/0005-esm-and-vitest.md)), Supertest for HTTP, Socket.IO clients for real-time. Browser end-to-end tests (Playwright) are not part of this project: the repository owner excluded browser and computer testing, so user flows are covered by component tests in jsdom and by API and worker integration tests against real MySQL and Redis.

## Levels

| Level       | Where                                        | Needs Docker                   | Covers                                                                                         |
| ----------- | -------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| Unit        | `packages/*/test`, `apps/*/src/**/*.spec.ts` | No                             | Pure logic: schemas, engine, validator, expression language, filters                           |
| Component   | `apps/web/src/**/*.test.tsx`                 | No                             | React components with React Testing Library in jsdom                                           |
| Integration | `apps/api/test`, `apps/worker/test`          | Phase 1: no; from Phase 2: yes | NestJS modules wired together, HTTP via Supertest, real MySQL and Redis once features use them |

## What each level covers

- **Unit** (`workflow-core`, `nodes`, `server-common`, `shared-types`, `*.spec.ts`): the engine's readiness, skip, merge, error and resume rules with golden fixtures; the validator; the expression language with attack strings; every node executor's success, invalid input and failure paths; encryption formats and key rotation; schemas and the permission matrix; the sample workflows (each must pass publish validation).
- **Component** (`apps/web`): each page that changes data (workflows, credentials, settings, executions, editor panels) against a mocked API: what is sent, what is shown, error messages, and what a role may not do. Live views use a fake socket.
- **Integration, API** (`apps/api/test`): every endpoint through HTTP with real MySQL and Redis: auth and token reuse, CSRF origin checks, account lockout, workspace isolation (404 to outsiders), roles, workflows and publishing, executions, webhooks (signatures, limits, idempotency), schedules mirrored into BullMQ, real-time rooms, credentials (secrets never returned).
- **Integration, worker** (`apps/worker/test`): runs from the queue to the database: node results, retries, waits and reconciliation, cancel, schedules across two workers, the credential leak test, key rotation, retention and quotas.

## Coverage gates (CI)

| Scope                                                    | Gate                    | Command                                                |
| -------------------------------------------------------- | ----------------------- | ------------------------------------------------------ |
| Engine (`workflow-core`)                                 | 90 % lines and branches | `pnpm --filter @flowforge/workflow-core test:coverage` |
| Backend (`api`, `worker`), unit and integration together | 80 % lines              | `pnpm test:integration --coverage`                     |
| Web                                                      | 60 % lines              | `pnpm --filter @flowforge/web test:coverage`           |

At the end of Phase 14: engine above 90 %, API 91 %, worker 87 %, web 62 % lines. Process entry points (`main.ts`, the seed and re-encryption scripts) are excluded; the startup and module tests cover their wiring.

## Flaky tests

Integration suites share one test database and run one file at a time (`--no-file-parallelism`); each test creates its own users and workspaces and removes them, and each run uses its own BullMQ prefix (`fftest:<id>`). Tests wait on conditions with deadlines instead of fixed sleeps.

## Seed data

`pnpm build` then `pnpm db:seed` creates a verified demo account (`SEED_EMAIL`, default `demo@flowforge.local`; `SEED_PASSWORD`, default `flowforge demo 2026`) with three sample drafts: a manual GitHub check with a branch, an order webhook, and an hourly schedule. It only adds what is missing and is refused in production unless `DEMO_MODE=true`. The samples call only hosts on the default demo allowlist.

## Conventions

- Test file names: `*.test.ts(x)` in `test/` folders or next to components; `*.spec.ts` for unit tests next to NestJS source.
- Tests that do not need real infrastructure replace it with small fakes through NestJS `overrideProvider` (example: `apps/api/test/health.test.ts`).
- Integration tests that need a database use the `flowforge_test` database, never development data.
- No test depends on another test's data or order.

## Phase 1 coverage

| Area                            | Tests                                                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Environment validation          | Defaults, coercion, every invalid variable listed, secrets never printed                                       |
| Logger                          | Secret redaction, service name on every line                                                                   |
| Shared schemas                  | Health summary and error body shape                                                                            |
| Database URL                    | MySQL 8 authentication option added, explicit settings kept                                                    |
| API error filter                | Codes, details, 500s hide internals, output matches the shared schema                                          |
| API health and request handling | `/health/live`, `/health/ready` 200/503, 404 body with request ID, safe incoming request IDs, security headers |
| Worker startup                  | Boots with Redis, fails without it, times out                                                                  |
| Web                             | Theme toggle and persistence, system status card (up, 503 body, unreachable), routing and 404 page             |

## Phase 2 coverage

- Shared auth/workspace request schemas and the role permission matrix.
- API unit tests for JWT signatures, issuer/audience, expiry, Argon2id, opaque hashes, cookie parsing and exact Origin checks.
- Web regression tests for session restoration, protected routes, registration, server errors, password autofill/reveal, refresh sharing and expired-token retry.
- `pnpm test:integration` applies committed migrations to `flowforge_test` (or `TEST_DATABASE_URL` ending in `_test`) and runs Supertest with real MySQL/Redis. It captures mail to exercise verification, reset and invitation links.
- Endpoint regressions include every workspace route returning 404 to outsiders, role restrictions, one-time tokens, refresh replay and concurrent rotation, all-device logout, ownership transfer races, and rate limits. Each case gets its own workspace and throttle window; created records are cleaned up.
- CI runs the integration command separately from the infrastructure-free suite. Local Windows runs can use `pnpm -r --workspace-concurrency=1 test` when concurrent test processes exhaust the default per-test timeout.
