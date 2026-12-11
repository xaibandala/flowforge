# Development Roadmap

Status: STEP 7 of the planning phase. Phase order follows development.md section 13. MVP versus post-MVP scope for each phase is defined in [mvp-scope.md](mvp-scope.md).

---

## Milestones

| Milestone         | After phase | What can be demonstrated                                                            |
| ----------------- | ----------- | ----------------------------------------------------------------------------------- |
| **M1 Foundation** | 2           | Register, log in, switch workspaces, invite a member                                |
| **M2 Editor**     | 5           | Build, save, validate and publish a workflow in the visual editor                   |
| **M3 First run**  | 8           | Run a workflow from the editor; nodes run in the worker; results stored             |
| **M4 Automation** | 11          | Webhook and scheduled workflows with live monitoring and history (**MVP complete**) |
| **M5 Production** | 16          | Credentials, hardening, full test suite, deployed public demo, portfolio docs       |

---

## Definition of Done (applies to every phase)

A phase is done only when all of these are true:

1. All acceptance criteria of the phase pass.
2. `pnpm lint`, `pnpm typecheck`, `pnpm test` pass locally and in CI (CI exists from Phase 1).
3. New code has tests at the levels listed for the phase; no skipped tests without a linked reason.
4. No `any` without a comment explaining why; no secrets in code; no `TODO` without an entry in `progress.md`.
5. Database changes are Prisma migrations that apply cleanly to an empty database.
6. Docs updated: the affected docs in `docs/`, `docs/development/progress.md`, an ADR for any architecture decision, and the README if user-visible.
7. The phase is committed and pushed to `main` (feature branches + PRs once CI is in place).

The per-phase "Definition of Done" below lists only what is specific to that phase.

---

## Phase 1: Project Setup and Architecture

**Objectives:** a working monorepo where all apps and packages build, test and talk to local MySQL and Redis.

**Features:** none user-facing.

**Tasks**

1. Root: `package.json` (pnpm pinned), `pnpm-workspace.yaml`, `.nvmrc`, `.editorconfig`, `.gitattributes` (LF), `.env.example`.
2. `packages/config`: tsconfig bases (`base`, `node`, `react`), ESLint flat config with import-boundary rules, Prettier.
3. Create all packages with `tsup` builds and one exported placeholder function each, and all apps (Vite React, NestJS api, NestJS worker context).
4. Prove the cross-package import works in web, api, worker and tests (R16; all ES modules per ADR-0005).
5. `docker-compose.yml` with MySQL 8.4, Redis 7 (AOF), Mailpit; health checks.
6. `packages/database`: Prisma setup and client export. (Prisma cannot create an empty migration, so the first migration is created with the Phase 2 tables.)
7. `packages/server-common`: env schema (Zod) and config loader, pino logger factory.
8. API: `/health/live`, `/health/ready`, global exception filter and error format, request ID, Helmet, CORS, Swagger.
9. Worker: boots, connects to Redis, logs ready.
10. Web: Tailwind, shadcn/ui init, React Router, TanStack Query provider, light/dark theme toggle, app shell layout.
11. GitHub Actions: install, lint, typecheck, test, build, with MySQL and Redis service containers.
12. Docs: `docs/README.md` (index), `docs/development/setup.md`, `progress.md`.

**Files:** root config files, `packages/*/package.json` + `src/index.ts` + `tsup.config.ts`, `apps/*` scaffolds, `docker-compose.yml`, `.github/workflows/ci.yml`.

**Dependencies:** none.

**Acceptance criteria**

- Fresh clone → `pnpm install` → `docker compose up -d` → `pnpm dev` starts web (5173), api (3000), worker with no errors.
- `GET /health/ready` returns 200 when MySQL and Redis are up and 503 when either is stopped.
- Web shows the app shell with working dark/light toggle.
- A function from `shared-types` is used by web, api and worker and covered by a test in each.
- CI is green on `main`.

**Tests:** unit test for env schema validation; integration test for `/health/ready`; one React render test.

**Phase DoD:** setup guide verified by following it from a clean clone.

---

## Phase 2: Authentication and Workspace Management

**Objectives:** secure accounts and multi-tenant workspaces with roles.

**Features:** register, verify email, log in/out, refresh rotation, forgot/reset password, profile, workspaces, members, invitations, ownership transfer, audit logging foundation, rate limiting.

**Tasks**

1. Prisma models and migration: users, refresh_tokens, user_tokens, workspaces, workspace_members, workspace_invitations, audit_logs.
2. `AuthModule`: Argon2id, JWT access tokens, refresh token families with reuse detection, cookie handling, Origin check.
3. Mail sending through Nodemailer → Mailpit; email templates (verification, reset, invitation).
4. `WorkspacesModule`, permission map in `server-common`, `WorkspaceAccessGuard`, `@RequirePermission()`.
5. `AuditModule` writer.
6. Redis-backed throttler with per-route limits.
7. Web: login, register, verify, forgot/reset pages; auth token store with silent refresh and request retry; workspace switcher; members and invitations pages; profile page.

**Files:** `apps/api/src/modules/{auth,users,workspaces,audit}/**`, `apps/api/src/common/{guards,decorators}/**`, `packages/server-common/src/permissions.ts`, `packages/shared-types/src/{auth,workspaces}.ts`, `apps/web/src/features/{auth,workspaces,settings}/**`.

**Dependencies:** Phase 1.

**Acceptance criteria**

- Endpoints A1–A9, U1–U2, W1–W6, M1–M8 behave as in the API spec, including the error codes.
- Reusing a rotated refresh token revokes the family and logs `auth.token_reuse_detected`.
- A user from workspace A gets 404 for every workspace B endpoint.
- A Viewer gets 403 on `members.manage` endpoints; an Admin cannot change the Owner.
- Registration creates a personal workspace; the verification email arrives in Mailpit.
- Page reload keeps the user logged in through the refresh cookie.

**Tests:** unit (token service, permission map, guards); integration (every auth and workspace endpoint, cross-workspace 404 suite, rate limits); e2e (register → verify → login → create workspace → invite → accept).

**Phase DoD:** `docs/security/security.md` started with the auth design.

---

## Phase 3: Workflow CRUD

**Objectives:** store, list, version and organize workflows.

**Features:** create, read, update (with revision check), delete, duplicate, archive/restore, tags, search and filters, publish and versions (without trigger syncing yet).

**Tasks**

1. Graph Zod schema (v1) in `shared-types`.
2. Prisma: workflows, workflow_versions, tags, workflow_tags.
3. `WorkflowsModule`: endpoints F1–F6, F8 (publish without trigger sync), F11–F12, V1–V3, G1–G4.
4. Web: workflow list with search, status and tag filters, create dialog, rename, duplicate, delete, archive; tags management; version history drawer.

**Files:** `packages/shared-types/src/graph.ts`, `apps/api/src/modules/workflows/**`, `apps/web/src/features/workflows/**`.

**Dependencies:** Phase 2.

**Acceptance criteria**

- Saving with a stale `expectedRevision` returns 409 `WORKFLOW_REVISION_CONFLICT`.
- Publishing creates version N+1 with an immutable graph; restore copies a version into the draft.
- Viewers can list and open workflows but every write returns 403.
- List filters and search combine correctly and paginate.

**Tests:** unit (graph schema); integration (all workflow endpoints, permissions, revision conflict); e2e (create, rename, tag, delete a workflow).

**Phase DoD:** `docs/features/workflows.md` written.

---

## Phase 4: Visual Workflow Builder

**Objectives:** a professional editor to build graphs visually.

**Features:** React Flow canvas, node library (from `@flowforge/nodes` definitions), custom node components per category, config panel with forms generated from config schemas, connect/delete edges, zoom, pan, minimap, controls, undo/redo, auto-layout, keyboard shortcuts, save with unsaved-changes guard, rename node with expression reference updates.

**Tasks**

1. `node-sdk` interfaces and `nodes` **definitions** for every MVP node (executors come in Phase 7).
2. Zustand editor store: graph state, selection, history stack (undo/redo), dirty flag.
3. Canvas components; handle rendering from node definitions (IF true/false, Switch cases, Merge inputs).
4. Config panel: React Hook Form + Zod resolver from `configSchema`; field widgets (text, expression-enabled text, select, key-value list, JSON, cron).
5. Auto-layout with dagre (or elkjs) left-to-right.
6. Toolbar: name, save, publish, activate (disabled until Phase 9/10), run (disabled until Phase 8).
7. Revision conflict dialog (reload or overwrite after confirm).

**Files:** `packages/node-sdk/src/**`, `packages/nodes/src/definitions/**`, `apps/web/src/features/editor/**`.

**Dependencies:** Phase 3.

**Acceptance criteria**

- Every MVP node can be dragged in, connected, configured and saved; reopening shows the same graph.
- Undo/redo covers add, delete, move, connect and config edits (at least 50 steps).
- Connections to a trigger's input or duplicate edges are refused in the UI.
- Leaving with unsaved changes asks for confirmation.
- Works in both light and dark themes.

**Tests:** unit (editor store reducers, undo/redo); component (config form generation for each node); e2e (build a 3-node workflow, save, reload, verify).

**Phase DoD:** editor screenshots added to `docs/features/editor.md`.

---

## Phase 5: Workflow Validation

**Objectives:** one validator, shared by editor and API, that blocks unrunnable workflows.

**Features:** save-time warnings and publish-time errors (engine doc §4), expression parsing and upstream-reference checks, validation shown on the canvas.

**Tasks**

1. `workflow-core`: graph validator, Kahn topological sort with cycle reporting, reachability.
2. Expression parser (AST) and reference extraction (evaluator comes in Phase 6).
3. API: F7 validate; F2/F4 return warnings; F8 publish rejects with 422.
4. Web: issues panel; node and edge error badges; click an issue to focus the node; expression syntax highlighting with errors.

**Files:** `packages/workflow-core/src/{validation,graph,expressions/parser}/**`, `apps/web/src/features/editor/validation/**`.

**Dependencies:** Phase 4.

**Acceptance criteria**

- Every validation error code in engine doc §4.2 is produced by a test graph and shown in the editor at the right node.
- Publishing an invalid workflow returns 422 with the same issues the editor shows.
- Expressions referencing a downstream or unknown node are errors.

**Tests:** unit (one test per error code; cycle detection; expression parser including rejected attack strings).

**Phase DoD:** `docs/engine/execution-engine.md` §4 matches the implementation.

---

## Phase 6: Workflow Execution Engine

**Objectives:** the framework-free engine in `workflow-core`, fully tested with in-memory adapters.

**Features:** planning, run loop, edge activation and skipping, inputs and Merge semantics, expression evaluator, timeouts, node retries, `onError` modes, wait/resume, cancellation, execution retry, event emission.

**Tasks**

1. Ports: `ExecutionStore`, `EventPublisher`, `NodeRegistry`, `Clock`.
2. Planner and run loop (engine doc §5).
3. Expression evaluator with limits and safe property access.
4. In-memory adapters and fake nodes for tests.
5. Fixture-based test harness and all fixtures listed in engine doc §8.

**Files:** `packages/workflow-core/src/{engine,expressions/evaluator,ports,testing}/**`, `packages/workflow-core/test/fixtures/**`.

**Dependencies:** Phase 5.

**Acceptance criteria**

- All engine fixtures pass, including crash-and-redelivery after every node (no node with `SUCCESS` runs twice).
- Expression evaluator rejects every attack string in the test list and enforces its limits.
- Engine coverage ≥ 90 % lines and branches.

**Tests:** unit and fixture tests only (no Docker needed).

**Phase DoD:** algorithm doc updated with any deviations; ADR if a rule changed.

---

## Phase 7: Node Registry and Node Executors

**Objectives:** real executors for MVP nodes, with security-critical capabilities.

**Features:** executors for every MVP node (see [mvp-scope.md](mvp-scope.md); Send Email comes in Phase 12 with credentials); SSRF-safe HTTP client; credential resolver interface (implemented in Phase 12); registry assembly.

**Tasks**

1. `packages/nodes/src/executors/**` for each MVP node.
2. Worker adapters: `SafeHttpClient` (R5: resolve-check-pin, redirect re-check, size and time limits).
3. `NodeRegistry` built from definitions + executors; registry completeness test (every definition has an executor).

**Files:** `packages/nodes/src/executors/**`, `apps/worker/src/adapters/safe-http/**`.

**Dependencies:** Phase 6.

**Acceptance criteria**

- Each executor has unit tests for success, invalid input and failure paths.
- SSRF tests block: `127.0.0.1`, `localhost`, `10/8`, `172.16/12`, `192.168/16`, `169.254.169.254`, `[::1]`, `[::ffff:127.0.0.1]`, decimal and octal IP forms, DNS names resolving to private IPs, and redirects to any of these.
- HTTP node honors timeout and response size limits.

**Tests:** unit (executors with fake context); integration (HTTP client against a local test server).

**Phase DoD:** `docs/security/security.md` SSRF section written.

---

## Phase 8: Background Jobs with BullMQ

**Objectives:** executions run in the worker through queues (milestone M3).

**Features:** `executions` queue, producer in API, processor in worker, Prisma `ExecutionStore`, manual and test runs (F13), priorities, queue retries, reconciliation task, cancel (E5) and retry (E6), basic execution result display in the editor.

**Tasks**

1. Prisma: executions, node_executions, execution_logs.
2. `server-common`: queue names and job payload types.
3. API `ExecutionsModule`: F13, E1–E6 (list and details basic; full UI in Phase 11).
4. Worker: `ExecutionProcessor`, `PrismaExecutionStore` with conditional claims, `maintenance` queue with reconciliation.
5. Web: Run and Test buttons; after a run, node statuses and outputs shown on the canvas (polling until Phase 11 adds sockets).

**Files:** `apps/api/src/modules/executions/**`, `apps/worker/src/{processors,adapters/prisma-execution-store}/**`, `packages/database/prisma/schema.prisma`.

**Dependencies:** Phase 7.

**Acceptance criteria**

- Manual run of `Manual Trigger → HTTP Request → IF → Log` completes and stores every node result.
- Killing the worker mid-execution and restarting it finishes the execution without re-running completed nodes.
- Deleting the BullMQ job of a `QUEUED` execution: reconciliation requeues it within its interval.
- Delay node of 30 s frees the worker slot and resumes on time.
- Cancel and retry behave as in the engine doc.

**Tests:** integration (queue processing with real Redis and MySQL; crash/redelivery; reconciliation); e2e (build and run a workflow from the editor).

**Phase DoD:** milestone M3 demo recorded (GIF) for the README.

---

## Phase 9: Webhook Triggers

**Objectives:** external systems can start workflows.

**Features:** trigger table syncing on publish, activate/deactivate (F9, F10), webhook intake (T3) with signature, timestamp and idempotency, webhook management (T1, T2), webhook URL and secret display in the editor.

**Tasks:** Prisma `webhook_endpoints`; publish sync; raw body handling; intake controller; per-endpoint rate limit; editor panel with URL, secret, copy buttons and a cURL/Node signing example.

**Dependencies:** Phase 8.

**Acceptance criteria**

- Signed request → 202 and an execution with the request as trigger output.
- Bad signature, old timestamp, inactive workflow, oversized body each return the documented error.
- Same `Idempotency-Key` twice → one execution, same `executionId` returned.
- Republishing keeps the same URL and secret.

**Tests:** unit (signature verification, header stripping); integration (intake end to end); e2e (activate a webhook workflow and trigger it).

**Phase DoD:** `docs/features/webhooks.md` with signing instructions.

---

## Phase 10: Scheduled Workflows

**Objectives:** cron-based workflows that never fire twice.

**Features:** `scheduled_triggers` sync, BullMQ job schedulers, `triggers` queue processor, deduplication, reconciliation of schedulers, cron and timezone input with a "next 5 runs" preview.

**Dependencies:** Phase 9.

**Acceptance criteria**

- A 1-minute schedule fires once per minute with two worker instances running.
- Deactivate stops firing; republish with a new cron updates the scheduler.
- Deleting a scheduler from Redis by hand: reconciliation restores it.

**Tests:** unit (cron validation, next-run preview); integration (scheduler registration, dedupe, reconciliation).

**Phase DoD:** `docs/features/schedules.md`.

---

## Phase 11: Execution History and Real-Time Monitoring

**Objectives:** see everything that runs, live (milestone M4, **MVP complete**).

**Features:** Socket.IO gateway with Redis adapter and worker emitter, rooms with access checks, sequence-based client sync, execution history page (filters, cursor pagination), execution details page (graph with statuses, node input/output, logs, retry/cancel), editor bottom panel with live logs, dashboard with stats (S1) and Recharts charts.

**Dependencies:** Phase 10.

**Acceptance criteria**

- Running a workflow updates node statuses on the canvas live without refresh.
- Disconnecting the network mid-run and reconnecting shows the correct final state.
- A user removed from a workspace stops receiving its events immediately.
- History filters by workflow, status, mode and date and paginates through 1,000+ executions smoothly.

**Tests:** integration (gateway auth and room checks); e2e (run and watch live; view history; retry a failed execution).

**Phase DoD:** README updated with MVP features and screenshots.

---

## Phase 12: Credentials and Integrations

**Objectives:** use external services securely.

**Features:** AES-256-GCM credential encryption with key versions, credential CRUD (C1–C6), credential types (SMTP, HTTP Basic, Bearer, API key header), `CredentialResolver` in worker, credential pickers in node config, Send Email node with worker `Mailer` adapter, Integrations page (N1, N2), secret redaction in outputs and logs.

**Dependencies:** Phase 11.

**Acceptance criteria**

- Secrets never appear in any API response, node output, log row, Redis job or application log (checked by a test that searches for a known secret value after a run).
- Deleting a credential in use returns 409 with the workflows that use it.
- Rotating the master key (new key version + re-encryption script) keeps all credentials working.

**Tests:** unit (encryption round trip, tamper detection, redaction); integration (credential endpoints, end-to-end secret leak test).

**Phase DoD:** security doc credential section complete.

---

## Phase 13: Security Hardening

**Objectives:** close the remaining gaps from the risk analysis.

**Tasks:** review every risk R1–R20 and record its status in `docs/security/security.md`; `DEMO_MODE` (email sandbox, HTTP allowlist, quotas); retention cleanup jobs; security headers review; dependency audit in CI (`pnpm audit`); log redaction review; webhook body limits; account lockout after repeated failures.

**Dependencies:** Phase 12.

**Acceptance criteria:** every risk has an implemented mitigation and a test, or a documented accepted-risk decision; `pnpm audit` has no high or critical findings; retention jobs delete old data in batches.

**Tests:** security regression suite (cross-workspace, SSRF, expression attacks, token reuse, CSRF origin checks).

---

## Phase 14: Automated Testing

**Objectives:** fill coverage gaps and make tests reliable.

**Tasks:** coverage report in CI with thresholds (engine 90 %, backend 80 %, web 60 %); Playwright suite for all e2e flows in development.md §11; seed data and sample workflows; flaky-test check (run e2e 3 times in CI nightly).

**Dependencies:** Phase 13.

**Acceptance criteria:** thresholds met; all e2e flows from development.md pass; `docs/testing/testing-strategy.md` describes what each level covers.

---

## Phase 15: Docker and Deployment

**Objectives:** a public demo on a VPS.

**Tasks:** multi-stage Dockerfiles (api, worker, web/Caddy), `docker-compose.prod.yml`, migration step on deploy, Caddy with HTTPS, GitHub Actions deploy workflow (build images → push to GHCR → SSH deploy), backups for MySQL (daily dump), `docs/deployment/deployment.md`.

**Dependencies:** Phase 14.

**Acceptance criteria:** demo reachable over HTTPS; deploy from `main` is one workflow run; restoring a backup to a fresh database works; containers run as non-root.

---

## Phase 16: Portfolio Documentation

**Objectives:** make the project easy to evaluate.

**Tasks:** final README (overview, demo link and account, architecture diagram, screenshots and GIFs, tech decisions, how to run locally); docs index review; ADRs complete; short case-study write-up of the engine and security design.

**Dependencies:** Phase 15.

**Acceptance criteria:** someone new can understand the project from the README in 5 minutes and run it locally from the setup guide in under 15 minutes.
