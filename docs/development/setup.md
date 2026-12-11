# Development Setup

Status: STEP 9 of the planning phase. This is the **recommended** setup. Phase 1 creates the files referred to here and turns this into a verified step-by-step guide.

---

## 1. Prerequisites

| Tool | Version | Check | Notes |
| --- | --- | --- | --- |
| Node.js | 22 LTS | `node --version` | Installed (v22.22.0) |
| pnpm | 10.x via Corepack | `pnpm --version` | **Not installed yet.** Run `corepack enable` in an administrator terminal, then `corepack prepare pnpm@latest --activate`. The exact version is pinned in `package.json` (`packageManager`) |
| Docker Desktop | current, WSL 2 backend | `docker --version` | Installed (29.8.2). Must be running before `docker compose up` |
| Git | 2.40+ | `git --version` | Installed (2.43) |

### Windows notes

- Set `git config --global core.autocrlf false`. The repo's `.gitattributes` enforces LF line endings; this removes the CRLF warnings seen so far.
- Keep the project on a short path without spaces (current path is fine).
- If file watching is slow, exclude the project folder from Windows Defender real-time scanning.

---

## 2. Editor

VS Code with these extensions (listed in `.vscode/extensions.json`):

- ESLint, Prettier
- Prisma
- Tailwind CSS IntelliSense
- Docker
- Playwright Test for VS Code
- EditorConfig

Settings: format on save with Prettier; use the workspace TypeScript version.

---

## 3. Local Services (`docker-compose.yml`)

| Service | Image | Port | Purpose |
| --- | --- | --- | --- |
| MySQL | `mysql:8.4` | 3306 | Database (`flowforge` and `flowforge_test`) |
| Redis | `redis:7-alpine` with AOF | 6379 | Queues, socket events, rate limits |
| Mailpit | `axllent/mailpit` | 1025 (SMTP), 8025 (web UI) | Catches all outgoing email in development |

All have health checks and named volumes. `docker compose down -v` resets everything.

## 4. Application Ports

| App | URL |
| --- | --- |
| Web | http://localhost:5173 |
| API | http://localhost:3000/api/v1 |
| API docs (Swagger) | http://localhost:3000/api/docs |
| Mailpit inbox | http://localhost:8025 |
| Bull Board (dev only) | http://localhost:3000/admin/queues |

The Vite dev server proxies `/api` and `/socket.io` to the API, so the browser uses one origin and cookies work without CORS issues.

---

## 5. Environment Variables (`.env.example`)

```bash
# General
NODE_ENV=development
APP_URL=http://localhost:5173          # Used in emails and CORS allowlist
API_PORT=3000
DEMO_MODE=false

# Database
DATABASE_URL=mysql://flowforge:flowforge@localhost:3306/flowforge

# Redis
REDIS_URL=redis://localhost:6379

# Auth
JWT_ACCESS_SECRET=change-me-at-least-32-characters
JWT_ACCESS_TTL=15m
REFRESH_TOKEN_TTL_DAYS=30

# Credential encryption (Phase 12): base64 32-byte keys; the highest version encrypts new data
CREDENTIALS_KEYS=1:base64key...
# Email
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USER=
SMTP_PASSWORD=
MAIL_FROM="FlowForge <no-reply@flowforge.local>"

# Limits
EXECUTION_RETENTION_DAYS=30
AUDIT_RETENTION_DAYS=365
WORKER_CONCURRENCY=5
```

Rules: the real `.env` is git-ignored; every variable is validated by the Zod env schema in `server-common` at startup; secrets are generated with `openssl rand -base64 32` (a `pnpm gen:secrets` script will print fresh values).

---

## 6. First Run (after Phase 1)

```bash
corepack enable
pnpm install
cp .env.example .env
docker compose up -d
pnpm db:migrate
pnpm db:seed          # demo user and sample workflows (from Phase 3 onward)
pnpm dev
```

---

## 7. Daily Workflow

- **Branches:** `main` is always green. Work on `phase-N/<short-name>` branches; open a PR; CI must pass; squash-merge.
- **Commits:** Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`), with the scope where useful (`feat(engine): ...`).
- **Before pushing:** `pnpm lint && pnpm typecheck && pnpm test`. A pre-commit hook (lint-staged) formats and lints changed files only.
- **Database changes:** edit `schema.prisma` → `pnpm db:migrate --name <change>` → commit the migration folder. Never edit an applied migration.
- **After each feature:** update the docs and `docs/development/progress.md` (development.md §15).

---

## 8. Recommended Order to Start Phase 1

1. Install pnpm (section 1) and set `core.autocrlf false`.
2. Start Docker Desktop.
3. Approve Phase 1; it is implemented in the order of its task list in the roadmap.
