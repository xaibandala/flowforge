# Progress Tracker

Updated after every phase and significant change (development.md §15).

## Current status

**All 16 phases are done and merged into `main` (2026-12-18). Remaining: host the public demo (needs a server, a domain and repository settings; see Open items).**

## Planning (STEPS 1–9)

All planning documents are done; see [docs/README.md](../README.md) for the list.

## Implementation phases

| Phase                               | Status |
| ----------------------------------- | ------ |
| 1 Project setup and architecture    | Done   |
| 2 Authentication and workspaces     | Done   |
| 3 Workflow CRUD                     | Done   |
| 4 Visual workflow builder           | Done   |
| 5 Workflow validation               | Done   |
| 6 Execution engine                  | Done   |
| 7 Node registry and executors       | Done   |
| 8 Background jobs                   | Done   |
| 9 Webhook triggers                  | Done   |
| 10 Scheduled workflows              | Done   |
| 11 History and real-time monitoring | Done   |
| 12 Credentials and integrations     | Done   |
| 13 Security hardening               | Done   |
| 14 Automated testing                | Done   |
| 15 Docker and deployment            | Done   |
| 16 Portfolio documentation          | Done   |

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

## Phase 2 summary

**Built**

- Prisma identity, token, workspace, membership, invitation and audit models, with the first migration.
- All auth, profile, workspace, member and invitation endpoints from A1–A9, U1–U2, W1–W6 and M1–M8.
- Argon2id passwords, JWT access tokens, rotating refresh-cookie families with reuse detection, verification/reset links, SMTP templates, exact Origin checks and Redis-backed limits.
- Global authentication and workspace guards, shared role permissions, scoped lookups, audit writes and concurrent ownership-transfer protection.
- Web registration/login, verification, password recovery/reset, profile and password settings, workspace switching/creation/rename/delete, members, invitations and ownership transfer.
- Memory-only access tokens, coordinated silent refresh, request retry, session restoration and query-cache clearing between accounts.
- Security documentation and an integration regression command wired into CI.

**Verified locally**

- Lint, formatting, all workspace typechecks and all app builds pass.

- 66 unit/component tests and 15 endpoint integration tests pass (81 total). The standard test command skips the infrastructure-dependent suite; `pnpm test:integration` runs it separately.
- Real MySQL/Redis regressions cover all cross-workspace routes, role permissions, email flows, token reuse and concurrent rotation, all-device logout, ownership-transfer races, and rate limits.
- The migration deploys to the dedicated test database and local development database. SMTP is captured during integration tests.
- Interactive browser/computer testing was excluded at the user's request; UI behavior was checked through component regression tests.
- One existing worker test exceeded its timeout while multiple builds/test processes ran concurrently; the full suite passed when run one package at a time.

**Limits and follow-up**

- Changes remain on the existing feature branch for review. Hosted CI and PR merge have not been verified.
- Already-issued access tokens expire after 15 minutes; refresh revocation is immediate, and workspace roles are rechecked per request.
- Browser end-to-end coverage remains planned. The current regression suite uses Supertest and React Testing Library.
- See [security/security.md](../security/security.md) for the auth design and later-phase security work.

## Phase 3 summary

**Built**

- Graph v1 schema, workflow/version/tag Prisma models and migration, workflow and tag API routes with workspace permissions and revision checks.
- Immutable numbered published versions, draft restore, archive/restore, duplicate, search, filters and pagination.
- Web workflow list and detail page, create dialog, tag management, and paginated version history drawer with version details and copy-to-draft.

**Verified locally**

- Graph schema unit tests, 18 MySQL/Redis API integration tests, and 17 web component tests pass.
- API and web typechecks, lint, and the web production build pass. Browser computer testing was excluded at the user's request.

## Phase 4 summary

**Built**

- Node definitions for all 13 MVP nodes in `@flowforge/nodes`, using the `node-sdk` interfaces.
- Zustand editor store with a single commit path, 100-step undo/redo, dirty tracking against the saved snapshot, and reference-updating renames.
- React Flow canvas with category palette, drag-and-drop, minimap, controls, theme support, and connection rules (`canConnect`) applied while dragging and in the store.
- Config panel generated from each definition's fields and validated with its Zod schema; dagre auto layout; toolbar with save, publish, and disabled Run/Activate.
- Unsaved-changes guard (in-app navigation and tab close) and revision conflict dialog (reload or overwrite).
- See [features/editor.md](../features/editor.md).

**Verified locally**

- Editor store, config form (every node), and auto-layout regression tests pass, along with lint, format check, typechecks, and builds.

**Deviations**

- No browser end-to-end test and no screenshots. The user asked for regression tests only (unit and component), no browser testing.
- Also fixed in this phase: the default rate limit now matches the spec (300/min per user), the throttler runs before the workspace guard, and the login page shows "Email or local username" only in development builds.

## Phase 5 summary

**Built**

- `workflow-core`: one validator for save and publish (engine doc §4), with 9 structural codes and every §4.2 publish code, plus `MULTIPLE_INPUTS` as a warning.
- Hand-written expression parser (AST, no `eval`): operator precedence, paths, literals, whitelisted functions, forbidden `__proto__`/`prototype`/`constructor`, 1,000-character and depth-32 limits, and node reference extraction.
- Kahn topological sort with cycle-member reporting, reachability, upstream lookup, and 5-field cron and time zone checks.
- API: F2/F4 return `meta.warnings`, F7 `POST /workflows/:id/validate` is new, F8 publish returns 422 `WORKFLOW_INVALID` with `details.issues`.
- Editor: the same validator runs on every change. Problems panel (click focuses the node), error/warning badges on nodes, red invalid edges, issues under config fields, and Publish disabled while errors remain.

**Verified locally**

- 42 `workflow-core` tests (one per validation code, parser attack strings, cycles), 19 API integration tests including validate and the 422 publish, web component tests, lint, format check, typechecks and builds.
- One existing integration test was updated: it published a disconnected node of an unknown type (`noOp`), which Phase 5 now correctly rejects.
- The API and worker test timeout is now 20 s: booting a Nest app sometimes took over the 5 s default while other builds ran (the flaky worker and health tests noted in Phase 2).

**Deviations**

- No syntax highlighting for expressions; expression errors appear under the config field instead.
- No browser tests or screenshots, per the user's request.

## Phase 6 summary

**Built**

- Framework-free engine in `workflow-core`: deterministic planning (trigger subgraph, Kahn order with canvas tie-breaks), the run loop, edge activation and skip spreading, Merge input maps, expression resolution, per-attempt timeouts, retries with exponential backoff and jitter, `onError` fail/continue/route, wait and resume, cancellation (signal and store flag), a 1-hour running budget, execution retry states, and events after every save.
- Expression evaluator walking the Phase 5 AST: all 27 whitelisted functions, own-property-only access on plain objects and arrays, 10,000-step and 1 MB result limits.
- Ports (`ExecutionStore`, `EventPublisher`, `NodeRegistry`, `Clock`, `ResumeScheduler`) and in-memory adapters at `@flowforge/workflow-core/testing`.
- `node-sdk`: `NodeError`, `ExecutionMode` with `RETRY`, `connectedInputs`, `resumeState` and `variables`.
- [ADR-0006](../architecture/decisions/0006-engine-recovery-rules.md): nodes left `RUNNING` by a crash run again, and retries copy only `SUCCESS` nodes.

**Verified locally**

- 172 `workflow-core` tests: 21 data fixtures covering every case in engine doc §8, crash and redelivery after each node of a chain, wait/resume, cancel (mid-node, between nodes, during backoff), execution retry, and evaluator attack strings.
- Coverage: 97 % lines and 92 % branches overall; `engine.ts` 100 % lines. A threshold (90 %) runs in CI.

**Deviations**

- Merge modes are left to the Phase 7 executor; the engine supplies the input map and `connectedInputs`. `combineByKey` is not in the node definition yet.

## Phase 7 summary

**Built**

- Executors for all 13 MVP nodes in `packages/nodes/src/executors` (Send Email stays in Phase 12): triggers, HTTP Request, Log Message, Transform Data, IF/ELSE (12 operators, all/any), Switch, Merge (append, object, requireAll), Delay (duration or date, at most 30 days), Set Variables, JSON Parser and Error Handler.
- `createBuiltInRegistry()` and a completeness test: every definition has an executor.
- `node-sdk`: `SafeHttpClient` and `CredentialResolver` in `NodeContext`; the engine takes them as dependencies (credentials implemented in Phase 12).
- `NodeSafeHttpClient` in the worker: resolve, check every address, pin the socket, re-check each redirect, 30 s and 10 MB limits, no compression. See [security.md](../security/security.md).
- Node schemas accept resolved expression values (any JSON) in expression fields; IF operators are a fixed list.

**Verified locally**

- 45 `nodes` tests (success, invalid input and failure for each executor) and 67 SSRF/HTTP client tests against a local server with a fake resolver.
- 3 end-to-end engine runs with the real built-in nodes: HTTP → variables → IF → transform → merge with expressions, error routing to the Error Handler, and Delay waiting.

**Deviations**

- Switch compares values loosely (`"2"` matches `2`), like IF's `equals`, since expressions and typed text mix.
- No real outbound proxy yet; noted in security.md for Phase 15.

## Phase 8 summary

**Built**

- Prisma: `executions`, `node_executions` and `execution_logs` (migration `20261217073904_executions`), with the extra engine columns listed in schema doc §8.4.
- `server-common`: queue names, job payloads, job IDs, priorities, pub/sub channels and shared job options. `QUEUE_PREFIX` env (default `ff:bull`) so tests never share jobs with a running dev worker.
- API `ExecutionsModule`: F13 (manual and test runs) and E1–E6 (cursor-paginated list, details, node result with derived input, logs, cancel, retry).
- Worker: `PrismaExecutionStore`, event publisher, `ExecutionProcessor` with cancel messages, and reconciliation on the `maintenance` queue. See engine doc §8.2.
- Engine: `run(id, { recover })` claims an execution left `RUNNING` by a dead worker.
- Web: Test run and Run published in the editor, a run panel polled every second (cancel, retry, failed nodes), and run status pills on canvas nodes.

**Verified locally**

- Integration with real MySQL and Redis: 6 worker tests (every acceptance criterion: the four-node run, crash recovery without rerunning finished nodes, requeue of a lost job, Delay freeing the worker and resuming on time, cancel and failure), 4 new API tests (F13 rules, cancel, retry copying only successful nodes, list/details/node/logs and pagination). All 29 integration tests pass.
- 39 web tests, including the run panel (start, polling until finished, retry, no run when saving fails).

**Deviations**

- Job IDs use `-` (`exec-{id}`) because BullMQ 6 rejects `:`.
- The Delay acceptance test uses 1.5 s instead of 30 s to keep the suite fast; the mechanism is the same.
- No e2e test or demo GIF (no browser testing in this project; see agreed working rules).
- Cancel of a `RUNNING` execution goes through Redis pub/sub plus the flag checked between nodes; the canvas updates by polling until Phase 11 adds sockets.

## Phase 9 summary

**Built**

- Prisma `webhook_endpoints` (migration `webhook_endpoints`), synced on publish, activate (F9), deactivate (F10) and archive. URL and secret survive republishing.
- Webhook intake (T3) with raw-body middleware, method check, per-endpoint rate limit, 1 MB limit, timestamp and HMAC signature, idempotency through `dedupe_key`, and header stripping; management (T1, T2).
- `server-common`: AES-256-GCM secret encryption and `ENCRYPTION_KEY` (required in production).
- Web: Activate/Deactivate in the editor and a Webhooks panel with URL, secret (hidden until shown), copy buttons, rotation, and cURL and Node.js signing examples.
- [webhooks.md](../features/webhooks.md) with signing instructions (Phase DoD); SSRF and webhook sections in security.md.

**Verified locally**

- 5 integration tests (intake end to end): signed request → 202 and a WEBHOOK execution with `{ body, headers, query }`; bad signature, old timestamp, missing signature, tampered body, oversized body, wrong method, unknown and inactive endpoints; one execution per Idempotency-Key; same URL and secret after republishing; rotation; unsigned form posts.
- Unit tests: signatures (window edges, rotation lists), header stripping, body parsing, secret encryption (tampering, wrong key), the web panel and both signing examples. The cURL recipe was checked against the server's HMAC with real `openssl`.

**Deviations**

- No e2e test (no browser testing in this project).
- Webhook bodies may be up to 1 MB as the API spec says, above the 256 KB cap the schema doc gives for manual `trigger_data`.

## Phase 10 summary

**Built**

- Prisma `scheduled_triggers` (migration `scheduled_triggers`), synced with webhooks on publish, activate, deactivate and archive; BullMQ job schedulers on the new `triggers` queue, ID = scheduled trigger ID.
- Worker `ScheduleProcessor`: each occurrence becomes a SCHEDULE execution with `dedupe_key = sch:{triggerId}:{time}`; late occurrences of deactivated workflows are dropped.
- Schedule reconciliation at worker startup and every minute: restores missing or outdated schedulers and removes orphans.
- `nextCronRuns` (cron-parser, the library BullMQ uses) and a "next 5 runs" preview with time zone suggestions in the editor.
- [schedules.md](../features/schedules.md) (Phase DoD).

**Verified locally**

- Worker integration with two worker instances: one scheduler and one pending occurrence after both register; the occurrence runs once to SUCCESS; redelivery on either worker is a duplicate; a scheduler deleted by hand is restored; a cron change is followed; deactivated and orphan schedulers are removed.
- API integration: publish, activate, republish with a new cron and time zone, deactivate and archive are mirrored into BullMQ; an invalid cron or time zone blocks publish.
- Unit: preview in UTC, Asia/Manila, and across the New York daylight-saving change; the web preview component.

**Deviations**

- The "fires once per minute with two workers" criterion is tested by promoting the pending occurrence instead of waiting a real minute.

## Phase 11 summary (MVP)

**Built**

- Socket.IO gateway in the API with the Redis adapter: access-token handshake, `workspace:join` and `execution:join` with the same membership and permission checks as REST, `eventSeq` in the join ack, and immediate removal from rooms when a member is removed (M3).
- Worker publishes engine events with the Redis emitter (replacing the Phase 8 pub/sub channel), adding `workspaceId` and `workflowId` to `execution:updated`.
- S1 `GET {ws}/stats`: totals, success rate, runs per UTC day, average duration, active workflows, top failing workflows, queue counts.
- Web: shared socket client that re-sends a fresh token on reconnect; `useLiveExecution` (E2 snapshot + seq-ordered events, re-join and reload on reconnect, polling only while offline); live canvas statuses and logs in the editor's run panel; execution history page (filters, cursor pagination with Load more, live refresh); execution details page (graph with statuses, node input/output, logs, retry/cancel); dashboard with stats and a Recharts chart.
- README updated with the MVP features (Phase DoD).

**Verified locally**

- Integration (3 tests): no or bad token → `UNAUTHENTICATED`; joins refused outside the workspace and for another workspace's execution; events from the worker's emitter reach members once and not outsiders; a removed member receives nothing more and cannot rejoin; S1 totals, rates, averages, days and validation.
- Component and unit tests: the run panel follows a run through socket events (stale events ignored, no extra requests), the event reducer, and the history page's filters and pagination.

**Deviations**

- No e2e tests and no screenshots (no browser testing in this project); README notes that screenshots come with Phase 16.
- The 1,000+ execution criterion is covered by cursor pagination over the `(workspace_id, created_at)` index rather than a browser run.

## Phase 12 summary

**Built**

- Keyring with key versions (`ENCRYPTION_KEY_VERSION`, `ENCRYPTION_PREVIOUS_KEYS`); webhook secrets moved onto it.
- `credentials` table; credential types SMTP, HTTP Basic, Bearer and API key header; slots accept a list of types.
- API: C1–C6 (secret values never returned, 409 `CREDENTIAL_IN_USE` with the workflows, SMTP test through the worker), N1 `/node-types`, N2 `/credential-types`, publish checks bound credentials. Audit actions `credential.created|updated|deleted`.
- Worker: credential resolver scoped to the execution's workspace, `lastUsedAt`, secret redaction in everything stored or emitted, nodemailer `Mailer` with SMTP SSRF checks, credential test processor.
- Nodes: HTTP Request uses an optional auth credential; new Send Email node (recipient and header-injection checks, 50 recipients max).
- `pnpm reencrypt` for key rotation.
- Web: Credentials page (list, add, edit without showing stored values, delete with the blocking workflows, test), Integrations section, credential picker per slot in the editor; the Credentials nav item is enabled.

**Verified locally**

- Integration, API: CRUD responses and audit rows never contain the secret; validation, unknown type and name conflicts; 409 on delete in use; publish refused for a credential of the wrong type; N1/N2.
- Integration, worker (leak test): a run sends a bearer token to a server that echoes it back, and an SMTP run whose server quotes the password; the known values are then searched for in the execution, node executions, logs and every Redis key of the run and not found. A credential of another workspace fails with `CREDENTIAL_NOT_FOUND`. Key rotation re-encrypts credentials and webhook secrets, is idempotent, and leaves them readable with the new key alone.
- Unit: keyring and formats, redactor, credential forms, executors, edit-form body.

**Deviations**

- The Integrations page is a section of the Credentials page and reads the shared definitions; N1/N2 serve the same data for API clients.
- Application logs never receive credential values (nothing logs them); the leak test covers stored and queued data.

## Phase 13 summary

**Built**

- Risk status table for R1–R20 in [security.md](../security/security.md), with the test that covers each.
- `DEMO_MODE`: HTTP host allowlist checked on every redirect, Send Email forced to the Mailpit sandbox, daily execution quota per workspace (429 `EXECUTION_QUOTA_EXCEEDED` for runs, retries and webhooks; schedule occurrences skipped).
- Account lockout: 10 failures per email in 15 minutes lock sign-in for 15 minutes (429 `ACCOUNT_LOCKED`, audit `auth.locked`), unknown emails included; cleared by a successful sign-in or a password reset.
- Nightly retention job (03:00 UTC): finished executions older than `EXECUTION_RETENTION_DAYS` and long-expired tokens, deleted in batches of 500; new `(status, created_at)` index.
- More log redaction paths; `pnpm audit --audit-level high` in CI, with overrides for `effect` and `minimatch`.

**Verified locally**

- Integration: lockout (known and unknown emails, audit, clearing), retention (only old finished executions, with their nodes and logs; tokens; 0 keeps everything), quota counting.
- Unit: demo host allowlist, including a redirect to an unlisted host.
- `pnpm audit`: no high or critical findings.

**Deviations**

- The security regression suite reuses the existing tests (non-member 404 on every workspace route, SSRF, expression attack strings, refresh reuse, CSRF origin) rather than a separate suite; the risk table names them.
- The optional HTTP idempotency header (R2) is not built; documented as accepted.
- Two moderate audit findings remain in a build tool (`@swc/cli`), accepted.

## Phase 14 summary

**Built**

- Coverage gates in CI: engine 90 % (existing), backend 80 % lines over unit and integration tests together (`pnpm test:integration --coverage`), web 60 % lines.
- Component tests for the Credentials, Workflows and Settings pages.
- `pnpm db:seed`: a demo account with three sample workflows, each checked by a publish-validation test.
- [testing-strategy.md](../testing/testing-strategy.md) describes what each level covers, the gates, flaky-test measures and seed data.

**Verified locally**

- Coverage: API 91 %, worker 87 %, web 62 % lines; engine gate passes. Seed runs and a second run adds nothing.

**Deviations**

- No Playwright suite and no nightly e2e runs: browser testing is excluded in this project. The flows from development.md §11 are covered by component and integration tests instead.

## Phase 15 summary

**Built**

- Multi-stage `Dockerfile` with `api`, `worker`, `migrate` and `web` (Caddy) targets; every container runs as non-root.
- `docker-compose.prod.yml` (project `flowforge-prod`): migrations before the apps, only Caddy published, Mailpit as the demo mail sandbox, daily MySQL backups.
- Caddy: automatic HTTPS, HSTS, CSP and other headers, SPA fallback, `/api` and `/socket.io` proxy.
- Deploy workflow: after CI passes on `main`, build and push the images to GHCR and roll out over SSH; skipped without `DEPLOY_HOST`.
- `TRUST_PROXY` for real client IPs behind Caddy; `DEMO_SMTP_HOST`/`DEMO_SMTP_PORT` keep workflow mail in Mailpit when account mail uses a real provider.
- [deployment.md](../deployment/deployment.md): setup, deploys, rollback, backups and restore.

**Verified locally**

- The four images build; the stack starts on `localhost` with migrations applied and every service healthy; HTTPS, HTTP→HTTPS redirect, headers and the API through Caddy work; all processes run as non-root; a backup restores into a fresh database with the same tables, rows and migrations.

**Not done here**

- The public demo over HTTPS and the SSH deploy job need a VPS, a domain and repository secrets (owner action; steps in deployment.md).

## Phase 16 summary

**Built**

- Final README: what it does, an architecture diagram (Mermaid) and run flow, key decisions with links, security, testing, running locally with the seeded demo account, deploying, tech stack.
- [Case study](../case-study.md) of the engine and security design.
- ADRs 0007 (real-time through a Redis emitter), 0008 (credential encryption and redaction), 0009 (no browser e2e suite).
- Feature pages for [credentials](../features/credentials.md) and [monitoring](../features/monitoring.md); documentation index reviewed, with a reading order and a note on planning-era status lines.

**Deviations**

- No screenshots or GIFs: browser and computer use are excluded in this project (ADR-0009). The README explains the product in text and a diagram instead.
- No demo link yet: it follows from the Phase 15 owner setup.

## After Phase 16: UI refresh and MUI

- Header, loading states (app loading screen, skeletons), Workflows page, sign-in pages, modals, breadcrumbs and Settings were redesigned after owner review.
- The web app moved from Tailwind CSS and shadcn/ui to MUI ([ADR-0010](../architecture/decisions/0010-mui-component-library.md)). All 64 web tests pass, with web line coverage at 63.7 %.

## Open items

- Set up the VPS, domain and the `DEPLOY_*` repository settings, then run the Deploy workflow (Phase 15 acceptance: demo reachable over HTTPS).
- Confirm CI passes on GitHub after the Phase 1 push.
- The first two commits still list a co-author; rewriting them is up to the repository owner.
- Phase 8: extract the infrastructure module duplicated between `api` and `worker` once both use Prisma and BullMQ.
