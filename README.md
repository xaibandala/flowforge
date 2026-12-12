# FlowForge

A visual workflow automation platform, in the spirit of n8n, Zapier and Make. Users build workflows by connecting nodes on a canvas. The backend validates, queues, runs and records them.

> **Status: Phase 2 implemented locally.** Project setup, account authentication and workspace management are available. Workflow CRUD, the visual editor and execution features remain planned. See [progress](docs/development/progress.md) and [development.md](development.md).

## Available now

Register and verify an account, sign in, recover or change a password, edit your profile, switch workspaces, invite teammates and manage roles. Sessions use rotating refresh cookies, workspace access is checked on every request, and security actions are audited.

## What it will do

- **Visual workflow builder**: drag, connect and configure nodes on a React Flow canvas, with undo/redo, auto-layout and live execution visualization.
- **Triggers**: manual, webhook (signature-verified) and scheduled (cron).
- **Nodes**: HTTP Request, Send Email, Transform Data, IF/ELSE, Switch, Merge, Delay, Set Variables, JSON Parser, Error Handler and more.
- **Execution engine**: runs workflows as directed acyclic graphs, with branching, data passing between nodes, retries, timeouts, cancellation, and executions that can pause and resume.
- **Background processing**: BullMQ queues and separate worker processes, so runs never depend on an HTTP request.
- **Real-time monitoring**: live node and execution status over Socket.IO, plus full execution history and logs.
- **Workspaces and teams**: role-based access control (Owner, Admin, Editor, Viewer), invitations and audit logs.
- **Credentials**: stored encrypted and never exposed in logs or execution results.
- **Versioning**: drafts, immutable published versions, and restoring earlier versions.

## Tech stack

| Area           | Technologies                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Frontend       | React, TypeScript, Vite, React Flow, Tailwind CSS, shadcn/ui, Zustand, TanStack Query, React Hook Form, Zod, Socket.IO, Recharts |
| Backend        | Node.js, NestJS, TypeScript, Prisma, MySQL, Redis, BullMQ, Socket.IO, JWT with refresh token rotation, Swagger/OpenAPI           |
| Infrastructure | Docker, Docker Compose, GitHub Actions, pnpm workspaces                                                                          |
| Testing        | Vitest, Supertest, Playwright                                                                                                    |

## Architecture

Modular monolith in a pnpm monorepo:

```
flowforge/
├── apps/
│   ├── web/              # React frontend
│   ├── api/              # NestJS REST API + Socket.IO gateway
│   └── worker/           # BullMQ workers that run workflows
├── packages/
│   ├── shared-types/     # Zod schemas and types shared by frontend and backend
│   ├── workflow-core/    # Execution engine, used by the API and the worker
│   ├── node-sdk/         # Node executor interface and registry
│   └── config/           # Shared TypeScript, ESLint and other config
├── infrastructure/
└── docs/
```

How a run flows: a trigger (manual, webhook or schedule) creates an execution and queues it in Redis. A worker picks it up and runs the nodes in dependency order through the node registry, saving each node's result to MySQL. Progress events go back to the browser through Redis and the API's Socket.IO gateway.

## Security highlights

- Argon2 password hashing, short-lived access tokens, rotating refresh tokens in httpOnly cookies
- Workspace-scoped authorization on every endpoint
- Encrypted credential storage
- SSRF protection on the HTTP Request node (blocks private IPs, internal services and cloud metadata endpoints)
- Safe expression evaluator: no `eval` and no user-written code
- Rate limiting, secure headers, input validation and audit logging

## Roadmap

1. Project setup and architecture
2. Authentication and workspace management
3. Workflow CRUD
4. Visual workflow builder
5. Workflow validation
6. Workflow execution engine
7. Node registry and node executors
8. Background jobs with BullMQ
9. Webhook triggers
10. Scheduled workflows
11. Execution history and real-time monitoring
12. Credentials and integrations
13. Security hardening
14. Automated testing
15. Docker and deployment
16. Portfolio documentation

## Getting started

Requires Node.js 22, pnpm (via Corepack) and Docker Desktop.

```bash
pnpm install
cp .env.example .env
docker compose up -d --wait
pnpm db:deploy
pnpm dev
```

Open http://localhost:5173. Full guide: [docs/development/setup.md](docs/development/setup.md).
