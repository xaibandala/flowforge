# Testing Strategy

Started in Phase 1; completed in Phase 14. Runner: Vitest everywhere ([ADR-0005](../architecture/decisions/0005-esm-and-vitest.md)), Supertest for HTTP, Playwright for end-to-end tests (from Phase 2).

## Levels

| Level       | Where                                        | Needs Docker                   | Covers                                                                                         |
| ----------- | -------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| Unit        | `packages/*/test`, `apps/*/src/**/*.spec.ts` | No                             | Pure logic: schemas, engine, validator, expression language, filters                           |
| Component   | `apps/web/src/**/*.test.tsx`                 | No                             | React components with React Testing Library in jsdom                                           |
| Integration | `apps/api/test`, `apps/worker/test`          | Phase 1: no; from Phase 2: yes | NestJS modules wired together, HTTP via Supertest, real MySQL and Redis once features use them |
| End-to-end  | `e2e/` (from Phase 2)                        | Yes                            | Full user flows in a browser against web, api and worker                                       |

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
