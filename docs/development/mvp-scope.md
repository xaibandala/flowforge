# MVP Scope

Status: STEP 8 of the planning phase. Addresses risk R1 (scope too large).

The **MVP** is complete at milestone M4 (end of Phase 11): a user can build a workflow visually, publish it, trigger it manually, by webhook or on a schedule, and watch it run live with full history. Everything needed for that, done properly (security, tests, docs), is MVP. Everything else is post-MVP and is built only after M4, in roadmap order.

Phases 12 to 16 are still part of the portfolio goal; they come after the MVP because the MVP must work end to end first.

---

## 1. Scope by Area

| Area               | MVP                                                                                                                                                                                                                                                                     | Post-MVP                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Auth**           | Register, email verification, login/logout, refresh rotation with reuse detection, forgot/reset password, change password, profile name                                                                                                                                 | Account lockout (Phase 13), 2FA, OAuth login (Google/GitHub), avatar upload, account deletion                                                                |
| **Workspaces**     | Personal workspace, create workspaces, members, invitations, 4 roles, ownership transfer, delete workspace                                                                                                                                                              | Workspace settings beyond name, usage quotas UI, per-workspace concurrency limits                                                                            |
| **Workflows**      | CRUD, revision conflict check, duplicate, archive/restore, tags, search and filters, publish, versions list/view/restore, activate/deactivate                                                                                                                           | Folders, import/export JSON, templates gallery, version diff view                                                                                            |
| **Editor**         | Canvas, node library, custom nodes, config forms, expression fields, validation badges and issues panel, undo/redo, auto-layout, minimap, controls, keyboard shortcuts, live execution overlay                                                                          | Expression autocomplete from output schemas (basic field list only in MVP), copy/paste between workflows, sticky notes, node grouping, collaborative editing |
| **Validation**     | All save-time and publish-time rules (engine doc §4)                                                                                                                                                                                                                    | Static detection of "both inputs may be active" for `MULTIPLE_INPUTS`                                                                                        |
| **Engine**         | Planning, sequential run loop, branching, skip, Merge (append, object, requireAll), expressions, timeouts, node retries, `onError` (fail, continue, route), Delay/resume, cancel, execution retry, crash safety                                                         | Merge `combineByKey`, parallel branch execution, For Each / loop nodes, sub-workflows, per-item processing, partial "run from this node"                     |
| **Triggers**       | Manual, Webhook (signature, timestamp, idempotency), Schedule (cron, timezone)                                                                                                                                                                                          | Polling triggers, app-specific triggers (e.g. new email), webhook response customization                                                                     |
| **Nodes**          | Manual/Webhook/Schedule Trigger, HTTP Request, Log Message, Transform Data, IF/ELSE, Switch, Merge, Delay, Set Variables, JSON Parser, Error Handler                                                                                                                    | Send Email (Phase 12, needs SMTP credentials), Database Query, JSONata in Transform, app integrations (Slack, Google Sheets, ...)                            |
| **Execution data** | History with filters, details with node input/output, logs, size limits                                                                                                                                                                                                 | Retention cleanup job (Phase 13; data stays small during development), export of execution data, search inside outputs                                       |
| **Real-time**      | Live node statuses, logs, history list updates, sequence-based resync                                                                                                                                                                                                   | Presence ("who is viewing"), browser notifications                                                                                                           |
| **Dashboard**      | Totals, success rate, executions per day chart, top failing workflows, queue counts                                                                                                                                                                                     | Per-workflow analytics, duration percentiles, alerts                                                                                                         |
| **Credentials**    | (Post-MVP, Phase 12.) MVP HTTP Request supports only public endpoints and headers typed into config                                                                                                                                                                     | Encrypted credentials, credential types, test button, Integrations page                                                                                      |
| **Security**       | Argon2id, JWT + rotation, CSRF origin checks, workspace isolation, RBAC, rate limiting, Helmet, CORS, Zod validation everywhere, SSRF-safe HTTP client, safe expression evaluator, webhook signatures, audit log for auth/member/publish/activate events, log redaction | `DEMO_MODE` (needed before the public demo, Phase 13), audit log UI filters, security headers fine-tuning, `pnpm audit` gate                                 |
| **Audit**          | Audit writer for security events; basic audit log page                                                                                                                                                                                                                  | Advanced filters and export                                                                                                                                  |
| **Testing**        | Tests required by each phase's DoD, CI on every push                                                                                                                                                                                                                    | Coverage thresholds, nightly flaky-test runs (Phase 14)                                                                                                      |
| **Deployment**     | Local Docker Compose for MySQL, Redis, Mailpit                                                                                                                                                                                                                          | Production images, VPS, HTTPS, backups, deploy pipeline (Phase 15)                                                                                           |

---

## 2. Why the Line Is Here

- **Credentials and Send Email after the MVP.** Encryption and secret redaction are security-critical and deserve a focused phase. The MVP can already show real automation with HTTP calls to public APIs and webhooks. Phase order in the roadmap already places credentials in Phase 12.
- **Sequential branch execution.** Running branches in parallel inside one execution adds locking and ordering problems for little visible gain; many executions already run in parallel.
- **No loops or sub-workflows.** They change the core graph model (DAG) and the planner. They are a clear, separate step for later.
- **Retention cleanup later, size limits now.** Size limits prevent damage immediately; cleanup is only needed once real traffic exists (before the public demo).
- **`DEMO_MODE` later.** It only matters once the app is public (Phase 15), and Phase 13 is placed before it.

---

## 3. MVP Acceptance Test

The MVP is complete when this scenario works on a fresh local setup, with the automated e2e test for it passing in CI:

1. Register, verify email in Mailpit, log in.
2. Create a workspace and invite a second user as Editor; the second user accepts.
3. Create a workflow: **Webhook Trigger → Transform Data → IF (amount > 100) → [true] HTTP Request to a public test API → Merge ← [false] Log Message → Set Variables**.
4. Validation flags a missing URL; fix it; publish; activate.
5. Send a signed webhook request with `amount: 150`; watch nodes turn green live; the false branch shows as skipped.
6. Send one with `amount: 50`; the other branch runs.
7. Send an unsigned request; it is rejected with 401.
8. Add a Schedule Trigger workflow every minute with a Delay node of 30 s; see it wait and resume.
9. Break the HTTP URL to a failing endpoint, republish, trigger, see the execution fail; fix and retry it from history; only the failed part runs again.
10. The second user, changed to Viewer, can see history but cannot run or edit.
