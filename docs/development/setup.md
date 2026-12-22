# Development Setup

How to run FlowForge locally. Phase 1 and Phase 2 regression checks verified on Windows 11 (2026-12-12).

---

## 1. Prerequisites

| Tool           | Version                | Check            | Notes                                                                                                                  |
| -------------- | ---------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Node.js        | 22 LTS (≥ 22.12)       | `node --version` | `.nvmrc` pins the major version                                                                                        |
| pnpm           | 10.34 (via Corepack)   | `pnpm --version` | `corepack enable pnpm`. The version is pinned in `package.json` (`packageManager`), so Corepack picks it automatically |
| Docker Desktop | current, WSL 2 backend | `docker info`    | Must be **running** before `docker compose up`                                                                         |
| Git            | 2.40+                  | `git --version`  |                                                                                                                        |

`corepack enable` writes into the Node.js install folder. With nvm for Windows (`C:\nvm`) this works in a normal terminal; with Node installed under `C:\Program Files` it needs an administrator terminal.

### Windows notes

- The repo's `.gitattributes` stores every text file with LF line endings. Optionally run `git config --global core.autocrlf false` to stop Git's "LF will be replaced by CRLF" warnings.
- If file watching is slow, exclude the project folder from Windows Defender real-time scanning.

---

## 2. First Run

```bash
pnpm install
cp .env.example .env          # then adjust ports if needed (section 4)
docker compose up -d --wait   # MySQL, Redis, Mailpit; waits until healthy
pnpm db:deploy                # apply committed database migrations
pnpm dev                      # builds shared packages, then runs web, api and worker in watch mode
```

Then open http://localhost:5173 and create an account. Open Mailpit to follow the verification link. After sign-in, the dashboard's **System status** card shows API, MySQL and Redis as Operational.

For a local demo account, run `corepack pnpm --filter @flowforge/api seed:dev` after migrations. Sign in with `admin` / `admin`. The command is repeatable and runs only in development against a local database; it resets that demo account's password each time.

For a demo account with sample workflows and dummy data (teammates, tags, credentials and 30 days of runs; `SEED_DEMO_DATA=false` skips it), run `pnpm build` and then `pnpm db:seed` (see [testing-strategy.md](../testing/testing-strategy.md#seed-data)).

---

## 3. URLs

| What                  | URL                                                |
| --------------------- | -------------------------------------------------- |
| Web app               | http://localhost:5173                              |
| API                   | http://localhost:3000/api/v1                       |
| API docs (Swagger)    | http://localhost:3000/api/docs                     |
| Health (live / ready) | http://localhost:3000/health/live, `/health/ready` |
| Mailpit inbox         | http://localhost:8025 (or `MAILPIT_UI_PORT`)       |

The Vite dev server proxies `/api`, `/health` and `/socket.io` to the API, so the browser uses one origin and cookies work without CORS setup.

---

## 4. Environment Variables

All variables are in `.env.example` with comments, and validated at startup by the Zod schema in `packages/server-common/src/env.ts`. The process refuses to start with a list of invalid variable names (never their values).

**Port conflicts.** Docker Compose reads its host ports from `.env`:

| Variable          | Default | Keep in sync with |
| ----------------- | ------- | ----------------- |
| `MYSQL_PORT`      | 3306    | `DATABASE_URL`    |
| `REDIS_PORT`      | 6379    | `REDIS_URL`       |
| `SMTP_PORT`       | 1025    | (used by both)    |
| `MAILPIT_UI_PORT` | 8025    |                   |

If another project already uses a port, change it in `.env` and run `docker compose up -d` again. Example: on the original development machine another project's Mailpit uses 1025/8025, so FlowForge uses `SMTP_PORT=1026` and `MAILPIT_UI_PORT=8026`.

`.env` is git-ignored. Never commit real secrets.

---

## 5. Commands

| Command                             | Does                                                                  |
| ----------------------------------- | --------------------------------------------------------------------- |
| `pnpm dev`                          | Build packages, then watch-run every package and app                  |
| `pnpm build`                        | Build everything in dependency order                                  |
| `pnpm test:integration`             | Migrate the dedicated test database and test auth/workspace endpoints |
| `pnpm test`                         | Vitest in every package and app                                       |
| `pnpm lint` / `pnpm format`         | ESLint / Prettier (write)                                             |
| `pnpm format:check`                 | Prettier check (used in CI)                                           |
| `pnpm typecheck`                    | `tsc --noEmit` everywhere (run `pnpm build:packages` first)           |
| `pnpm --filter @flowforge/api test` | Tests for one package or app                                          |
| `docker compose down`               | Stop services (`-v` also deletes their data)                          |

---

## 6. Editor

VS Code with the extensions in `.vscode/extensions.json` (ESLint, Prettier, Prisma, Docker, Playwright, Vitest, EditorConfig). Enable format on save with Prettier.

---

## 7. Daily Workflow

- **Branches:** `main` is always green. From Phase 2 on, work on `phase-N/<short-name>` branches, open a pull request, wait for CI, squash-merge.
- **Commits:** Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`), with a scope where useful (`feat(engine): ...`).
- **Before pushing:** `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test`.
- **Database changes:** edit `packages/database/prisma/schema.prisma` → `pnpm db:migrate --name <change>` → commit the migration folder. Never edit an applied migration.
- **After each feature:** update the docs and `docs/development/progress.md`.

---

## 8. Troubleshooting

| Problem                                              | Fix                                                                  |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| `docker compose up` says "port is already allocated" | Another program uses the port. Change it in `.env` (section 4)       |
| `/health/ready` shows MySQL down                     | Check `docker compose ps`; check `DATABASE_URL` matches `MYSQL_PORT` |
| API exits with "Invalid environment configuration"   | The message lists the variables to fix in `.env`                     |
| `pnpm typecheck` cannot find `@flowforge/...` types  | Run `pnpm build:packages` first; apps use the built package output   |
| `pnpm` is not recognized                             | Run `corepack enable pnpm` (section 1)                               |
