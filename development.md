# Expert-Level Full-Stack Project: FlowForge — Workflow Automation Platform

Act as a Senior Software Architect, Staff Full-Stack Engineer, and Technical Lead.

I want to build an expert-level, production-oriented Workflow Automation Platform called **FlowForge**, inspired by n8n, Zapier, and Make.

This project is intended for my professional Full-Stack Developer portfolio. The goal is to demonstrate advanced frontend engineering, backend architecture, asynchronous processing, workflow execution, API development, security, testing, and deployment skills.

Do not treat this as a basic CRUD application.

Your responsibility is to guide me through the complete software development lifecycle, from architecture and documentation to implementation, testing, and deployment.

---

# 1. PROJECT OVERVIEW

FlowForge is a web-based workflow automation platform that allows users to visually create, configure, execute, and monitor automated workflows.

Users should be able to create workflows by connecting nodes on a visual canvas.

Example workflow:

Webhook Trigger → Validate Data → IF Condition → Send Email → Save Execution Result

Another example:

Schedule Trigger → HTTP Request → Evaluate Response → Send Notification

The platform must support configurable nodes, workflow execution, background jobs, execution history, error handling, and real-time monitoring.

The application should feel like a real SaaS product.

# 2. TECHNOLOGY STACK

## Frontend

- React
- TypeScript
- Vite
- React Flow (@xyflow/react)
- MUI (Material UI); Tailwind CSS and shadcn/ui were used until ADR-0010
- Zustand for state management
- TanStack Query for server state
- React Hook Form
- Zod
- Socket.IO Client
- Recharts

## Backend

- Node.js
- NestJS
- TypeScript
- REST API
- Prisma ORM
- MySQL
- Redis
- BullMQ
- Socket.IO
- JWT Authentication
- Refresh Token Authentication
- Swagger / OpenAPI
- Zod for request validation (via nestjs-zod), with schemas shared with the frontend through `packages/shared-types`
- Nodemailer for email (SMTP provider configurable via environment variables)

## Infrastructure

- Docker
- Docker Compose
- Redis
- MySQL
- Mailpit (local SMTP server for development email testing)
- GitHub Actions
- Vitest (replaces Jest, see docs/architecture/decisions/0005-esm-and-vitest.md)
- Supertest
- Playwright

Use a modular monolith architecture initially. Do not introduce microservices unless there is a justified architectural reason.

# 3. SYSTEM ARCHITECTURE

Design the platform with the following components:

1. React Frontend Application
2. NestJS Backend API
3. Workflow Execution Engine
4. Workflow Scheduler
5. BullMQ Queue System
6. Background Worker
7. MySQL Database
8. Redis
9. Real-Time Monitoring Gateway
10. Integration and Node Registry

Explain the responsibility of each component.

The workflow execution engine must be designed independently from the frontend.

The frontend must never directly execute workflow logic.

The backend must be responsible for validating, scheduling, executing, and recording workflows.

The worker runs as a separate process from the API. Execution events produced by the worker (node started, node finished, execution status changes) must reach the Socket.IO gateway in the API through Redis (Redis pub/sub or the Socket.IO Redis adapter). The worker must never depend on the API process being in memory with it.

Scheduled triggers must be registered so that running multiple API or worker instances never causes duplicate scheduled executions (use BullMQ job schedulers with deterministic job IDs).

# 4. CORE FEATURES

## Authentication and User Management

- User registration
- Login and logout
- JWT access tokens
- Refresh token rotation
- Password hashing using Argon2 or bcrypt
- Email verification
- Password reset
- User profile
- Workspace management
- Role-based access control

Workspace roles:

- Owner
- Admin
- Editor
- Viewer

## Workflow Management

- Create workflow
- Edit workflow
- Delete workflow
- Duplicate workflow
- Save workflow
- Publish workflow
- Activate and deactivate workflow
- Workflow versioning
- Workflow status management
- Workflow search
- Workflow folders or tags

Workflow statuses:

- Draft
- Active
- Inactive
- Archived

Workflow lifecycle and versioning rules:

- Every workflow has one editable draft graph.
- Publishing creates a new immutable `WorkflowVersion` containing a snapshot of the draft graph.
- A workflow can only be activated if it has at least one published version.
- Active workflows (webhooks, schedules) always execute the latest published version, never the draft.
- Editing an active workflow changes only the draft; the running behavior changes only after the next publish.
- Manual executions from the editor may run the current draft (marked as a test execution).
- Archived workflows cannot be activated or executed until restored.

## Visual Workflow Builder

Use React Flow.

The editor must support:

- Drag-and-drop nodes
- Connecting nodes
- Custom node components
- Node configuration forms
- Node validation
- Edge validation
- Canvas zoom and pan
- Minimap
- Controls
- Undo and redo
- Auto-layout
- Save workflow
- Workflow execution
- Execution visualization

Node categories:

### Trigger Nodes

- Manual Trigger
- Webhook Trigger
- Schedule Trigger

### Action Nodes

- HTTP Request
- Send Email
- Log Message
- Transform Data
- Database Query (post-MVP)

Transform Data must not execute user-written JavaScript or any arbitrary code. It uses declarative field mappings combined with the expression language defined below (or a safe, sandbox-free language such as JSONata).

Database Query (post-MVP) may only connect to external databases configured by the user through stored credentials. It must never access FlowForge's own database. Queries must be parameterized, read-only by default, and subject to timeouts and row limits.

### Logic Nodes

- IF / ELSE
- Switch
- Merge
- Delay

### Utility Nodes

- Set Variables
- JSON Parser
- Error Handler

Each node must have a configuration schema, validation logic, execution logic, and typed input/output data.

### Expression Language (Data Passing Between Nodes)

Node configuration fields may reference data from the trigger and from previously executed nodes using a template syntax, for example:

- `{{ $trigger.body.email }}`
- `{{ $node["HTTP Request"].output.body.id }}`
- `{{ $vars.customerName }}`

Requirements:

- Expressions are evaluated on the backend only, by a safe evaluator (no `eval`, no `Function`, no access to Node.js globals).
- Only path access, literals, and a small whitelisted set of helper functions are supported.
- Expressions may only reference nodes that are upstream of the current node.
- Expression references are validated when the workflow is saved and published.
- The editor provides autocomplete for available upstream data where practical.

### Integrations

The Integrations page lists the available node types and the credential types they need (for example: SMTP, HTTP Basic Auth, HTTP Bearer Token, API Key Header). Each credential type has a schema that defines its fields. It is generated from the node registry, not hardcoded in the frontend.

# 5. WORKFLOW EXECUTION ENGINE

This is the most important part of the project.

Design a backend workflow execution engine that can:

- Parse workflow definitions
- Validate the workflow graph
- Reject cycles: workflows must be directed acyclic graphs (DAGs); loops are out of scope
- Identify trigger nodes
- Traverse connected nodes
- Execute nodes in the correct order
- Pass data between nodes
- Support conditional branches
- Support multiple execution paths
- Track node execution status
- Store execution results
- Handle execution failures
- Retry failed jobs
- Support cancellation
- Enforce execution timeouts
- Prevent duplicate executions where applicable
- Record execution logs

Execution statuses:

- Pending
- Queued
- Running
- Waiting
- Success
- Failed
- Cancelled

Node execution statuses:

- Pending
- Running
- Waiting
- Success
- Failed
- Skipped (the node is on a branch that was not taken)
- Cancelled

Branching and merge rules:

- IF / ELSE and Switch nodes activate only the matching output branch(es). Every node reachable only through inactive branches is marked Skipped.
- A node with multiple incoming edges runs once all of its upstream nodes have finished (Success or Skipped). It is Skipped if all of its upstream nodes were Skipped.
- The Merge node defines how multiple inputs are combined (for example: append, combine by key, wait for all active inputs).

Resumable execution:

- Executions must be resumable. A Delay node, or any node in the Waiting status, must not keep a worker busy.
- When an execution must wait, the engine saves the execution state (completed node outputs and pending nodes) to the database and schedules a BullMQ delayed job to resume it.
- A resumed execution continues from the saved state and does not re-run completed nodes.

Implement a node execution interface that allows additional node types to be added without modifying the core execution engine.

Example conceptual interface:

NodeExecutor:

- validate()
- execute()
- getInputSchema()
- getOutputSchema()

Do not hardcode every node's behavior inside one giant service.

Use a registry or strategy pattern.

Explain the execution algorithm before implementing it.

# 6. BACKGROUND PROCESSING

Use Redis and BullMQ.

Implement:

- Workflow execution queues
- Background workers
- Job retries
- Exponential backoff
- Job prioritization
- Scheduled workflow execution
- Execution timeouts
- Failed job management
- Queue monitoring

Ensure that background jobs are handled independently of HTTP request lifecycles.

Use appropriate database transactions and idempotency mechanisms.

# 7. DATABASE DESIGN

Use MySQL with Prisma ORM.

Design a normalized database schema for:

- Users
- Workspaces
- Workspace Members
- Workspace Invitations
- Workflows
- Workflow Versions
- Workflow Executions
- Node Executions
- Execution Logs
- Credentials
- Webhook Endpoints
- Scheduled Triggers
- Audit Logs
- Refresh Tokens
- Email Verification and Password Reset Tokens

For each table, provide:

- Fields
- Data types
- Primary keys
- Foreign keys
- Indexes
- Unique constraints
- Relationships

Use appropriate timestamps.

Explain important database design decisions.

Graph storage (single source of truth):

- The workflow graph (nodes, edges, node configurations, canvas positions) is stored as a validated JSON document.
- `Workflows` holds the current editable draft graph.
- `WorkflowVersions` holds immutable published graph snapshots.
- Executions always reference the exact `WorkflowVersion` (or draft snapshot for test runs) they ran, so history stays accurate after later edits.
- Do not also store the graph in separate node and edge tables. The JSON structure is validated with a shared Zod schema.

Roles and permissions:

- Workspace roles (Owner, Admin, Editor, Viewer) are a fixed enum on `WorkspaceMembers`.
- The role-to-permission mapping lives in code (a typed permission map), not in database tables. Custom roles are out of scope.

Store refresh tokens, email verification tokens, and password reset tokens only as hashes.

Sensitive credentials must not be stored in plaintext.

# 8. API DESIGN

Design RESTful API endpoints for the groups below.

All workspace-owned resources are scoped under `/api/v1/workspaces/:workspaceId/...` so that workspace authorization is explicit in every request. In the list below, `{ws}` means `/api/v1/workspaces/:workspaceId`.

Authentication:

- POST /api/v1/auth/register
- POST /api/v1/auth/login
- POST /api/v1/auth/logout
- POST /api/v1/auth/refresh
- POST /api/v1/auth/verify-email
- POST /api/v1/auth/resend-verification
- POST /api/v1/auth/forgot-password
- POST /api/v1/auth/reset-password
- GET /api/v1/auth/me

User profile:

- PATCH /api/v1/users/me
- POST /api/v1/users/me/change-password

Workspaces:

- GET /api/v1/workspaces
- POST /api/v1/workspaces
- GET {ws}
- PATCH {ws}
- DELETE {ws}

Workspace members and invitations:

- GET {ws}/members
- PATCH {ws}/members/:memberId (change role)
- DELETE {ws}/members/:memberId
- POST {ws}/invitations
- GET {ws}/invitations
- DELETE {ws}/invitations/:invitationId
- POST /api/v1/invitations/:token/accept

Workflows:

- GET {ws}/workflows
- POST {ws}/workflows
- GET {ws}/workflows/:workflowId
- PATCH {ws}/workflows/:workflowId
- DELETE {ws}/workflows/:workflowId
- POST {ws}/workflows/:workflowId/duplicate
- POST {ws}/workflows/:workflowId/publish
- POST {ws}/workflows/:workflowId/activate
- POST {ws}/workflows/:workflowId/deactivate
- POST {ws}/workflows/:workflowId/execute
- POST {ws}/workflows/:workflowId/validate

Workflow versions:

- GET {ws}/workflows/:workflowId/versions
- GET {ws}/workflows/:workflowId/versions/:versionId
- POST {ws}/workflows/:workflowId/versions/:versionId/restore (copy into draft)

Executions:

- GET {ws}/executions
- GET {ws}/executions/:executionId
- GET {ws}/executions/:executionId/logs
- POST {ws}/executions/:executionId/cancel
- POST {ws}/executions/:executionId/retry

Webhooks (public, signature-verified):

- POST /api/v1/webhooks/:webhookId

Credentials:

- GET {ws}/credentials
- POST {ws}/credentials
- GET {ws}/credentials/:credentialId (metadata only, never secret values)
- PATCH {ws}/credentials/:credentialId
- DELETE {ws}/credentials/:credentialId

Node registry and integrations:

- GET /api/v1/node-types (node catalog with configuration schemas)
- GET /api/v1/credential-types

Audit logs:

- GET {ws}/audit-logs

Dashboard:

- GET {ws}/stats (execution counts, success rate, recent failures)

Webhook requirements:

- Signature verification uses the raw request body (configure NestJS to keep the raw body for this route).
- Support an optional idempotency key header to prevent duplicate executions.
- Return quickly after queueing the execution; never wait for the workflow to finish.

You may add, remove, or adjust endpoints if there is a better RESTful design.

For each endpoint, specify:

- HTTP method
- URL
- Purpose
- Request body
- Response
- Authentication requirements
- Authorization requirements
- Validation
- Error responses

Use consistent response formats and pagination.

# 9. SECURITY REQUIREMENTS

Implement security best practices:

- Password hashing
- JWT authentication
- Refresh token rotation
- RBAC
- Workspace-level authorization
- Input validation
- Rate limiting
- Secure HTTP headers
- CORS configuration
- SQL injection prevention
- XSS prevention
- CSRF protection: the access token is kept in memory on the frontend; the refresh token is stored in an httpOnly, Secure, SameSite=Strict cookie scoped to the refresh endpoint. Cookie-authenticated endpoints (refresh, logout) must verify the Origin header or use a CSRF token.
- Audit logging
- Secure credential encryption
- Webhook signature verification
- SSRF protection for HTTP Request nodes
- Request timeouts
- Execution resource limits

The HTTP Request node must prevent access to internal services, private IP addresses, cloud metadata endpoints, and unauthorized destinations.

Do not allow users to execute arbitrary shell commands.

Do not expose secrets in logs or execution results.

# 10. FRONTEND UI/UX

Create a professional SaaS dashboard.

Design direction:

- Modern developer-focused interface
- Clean and minimal layout
- Professional dark/light mode
- Responsive design
- Consistent spacing
- Reusable components
- Good typography
- Clear visual hierarchy
- Loading states
- Empty states
- Error states
- Toast notifications

Main pages:

1. Login
2. Register
3. Dashboard
4. Workspaces
5. Workflow List
6. Workflow Editor
7. Execution History
8. Execution Details
9. Credentials Management
10. Integrations
11. Settings
12. User Profile
13. Workspace Members
14. Audit Logs

Workflow editor layout:

- Left sidebar: Node library
- Center: React Flow canvas
- Right sidebar: Selected node configuration
- Top toolbar: Workflow name, save, publish, activate, execute
- Bottom panel: Execution logs and node results

The interface must be intuitive and professional enough for a portfolio demonstration.

# 11. TESTING

Implement a comprehensive testing strategy.

Unit Tests:

- Node executors
- Workflow validation
- Workflow graph traversal
- Conditional branching, skipped branches, and merge behavior
- Expression evaluator (including rejection of unsafe expressions)
- Resuming waiting executions
- SSRF protection in the HTTP Request node
- Execution engine
- Authentication services
- Authorization guards

Integration Tests:

- REST API endpoints
- Database operations
- BullMQ queue processing
- Workflow execution
- Webhook triggers

End-to-End Tests:

- Registration and login
- Create workflow
- Connect nodes
- Configure nodes
- Save workflow
- Execute workflow
- View execution history
- Retry failed executions

Include test fixtures and sample workflows.

# 12. PROJECT STRUCTURE

Design a scalable monorepo using pnpm workspaces.

Suggested initial structure:

flowforge/
├── apps/
│ ├── web/
│ ├── api/
│ └── worker/
├── packages/
│ ├── shared-types/
│ ├── workflow-core/
│ ├── node-sdk/
│ └── config/
├── infrastructure/
│ ├── docker/
│ └── scripts/
├── docs/
│ ├── architecture/
│ ├── database/
│ ├── api/
│ ├── features/
│ ├── development/
│ ├── security/
│ ├── testing/
│ └── deployment/
├── docker-compose.yml
├── pnpm-workspace.yaml
├── package.json
└── README.md

You may improve this structure based on architectural requirements.

The workflow execution engine should be reusable by the API and worker applications.

Avoid unnecessary abstractions.

# 13. DEVELOPMENT ROADMAP

Divide the project into phases.

Phase 1: Project Setup and Architecture
Phase 2: Authentication and Workspace Management
Phase 3: Workflow CRUD
Phase 4: Visual Workflow Builder
Phase 5: Workflow Validation
Phase 6: Workflow Execution Engine
Phase 7: Node Registry and Node Executors
Phase 8: Background Jobs with BullMQ
Phase 9: Webhook Triggers
Phase 10: Scheduled Workflows
Phase 11: Execution History and Real-Time Monitoring
Phase 12: Credentials and Integrations
Phase 13: Security Hardening
Phase 14: Automated Testing
Phase 15: Docker and Deployment
Phase 16: Portfolio Documentation

For each phase, provide:

- Objectives
- Features
- Tasks
- Files to create
- Dependencies
- Acceptance criteria
- Tests
- Definition of Done

# 14. DEVELOPMENT RULES

Follow these rules throughout the project.

1. Do not generate the entire application in a single response.
2. Work incrementally, phase by phase.
3. Prioritize correct architecture over quick hacks.
4. Do not skip database design.
5. Do not skip security.
6. Do not skip testing.
7. Do not use mock implementations in completed core features unless explicitly marked as temporary.
8. Do not use `any` in TypeScript unless there is a justified reason.
9. Avoid giant services and duplicated logic.
10. Use clean code and meaningful naming.
11. Follow NestJS best practices.
12. Follow React best practices.
13. Use dependency injection appropriately.
14. Use environment variables for secrets and configuration.
15. Never hardcode secrets.
16. Ensure all database migrations are reproducible.
17. Keep frontend and backend types consistent.
18. Explain complex architectural decisions.
19. Identify security risks before implementing risky features.
20. Do not silently change established architecture.

# 15. DOCUMENTATION AND SOURCE OF TRUTH

Maintain project documentation.

Create:

- docs/README.md
- docs/architecture/system-architecture.md
- docs/architecture/decisions/
- docs/database/schema.md
- docs/api/api-specification.md
- docs/features/
- docs/development/roadmap.md
- docs/development/progress.md
- docs/security/security.md
- docs/testing/testing-strategy.md

Create a root README.md for the portfolio.

The documentation must reflect the actual implementation.

Before implementing any feature:

1. Review the relevant documentation.
2. Check the current architecture.
3. Identify dependencies.
4. Plan the implementation.

After implementing any feature:

1. Update the documentation.
2. Update the progress tracker.
3. Record important architectural decisions.
4. Identify unfinished work.
5. Add or update tests.

Documentation is the source of truth.

# 16. HOW TO START

Do not start coding the entire application yet.

First, perform the following:

STEP 1:
Analyze the project requirements and identify potential architectural risks.

STEP 2:
Produce the complete system architecture.

STEP 3:
Produce the monorepo folder structure.

STEP 4:
Design the database schema and explain the relationships.

STEP 5:
Design the workflow execution engine architecture and algorithm.

STEP 6:
Define the API specification.

STEP 7:
Create the development roadmap with acceptance criteria.

STEP 8:
Identify the MVP scope versus advanced features.

STEP 9:
Recommend the initial development setup.

STEP 10:
Wait for my approval before proceeding to Phase 1 implementation.

When I approve, guide me through the implementation one phase at a time.

For every implementation phase:

- Explain what we are building.
- Provide the exact files to create or modify.
- Generate complete code for those files.
- Explain important decisions.
- Provide commands to run.
- Provide tests.
- Verify consistency with previous phases.
- Do not skip ahead.

Your final goal is a fully functional, secure, well-documented, production-oriented Workflow Automation Platform that demonstrates expert-level full-stack engineering skills.

Begin with STEP 1: Analyze the project requirements and identify potential architectural risks.
