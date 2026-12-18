# Deployment

The public demo runs on one VPS with Docker Compose (decision in [system-architecture.md](../architecture/system-architecture.md)). Everything needed is in the repository:

| File                                            | Purpose                                                                    |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| `Dockerfile`                                    | One multi-stage build with four targets: `api`, `worker`, `migrate`, `web` |
| `docker-compose.prod.yml`                       | The production stack                                                       |
| `infrastructure/caddy/Caddyfile`                | HTTPS, security headers, SPA serving, `/api` and `/socket.io` proxy        |
| `infrastructure/backup/backup.sh`               | Daily MySQL dump                                                           |
| `infrastructure/deploy/.env.production.example` | Every setting the server needs                                             |
| `.github/workflows/deploy.yml`                  | Build, push to GHCR and roll out, after CI passes on `main`                |

## The stack

```
Internet ──► caddy (80/443) ──► /api, /socket.io, /health/live ──► api ──┐
                     └──► static SPA                                     ├──► mysql, redis
                                                   worker ◄── BullMQ ────┘
migrate (runs once per deploy) · mailpit (demo mail sandbox) · backup (daily dump)
```

- Only Caddy publishes ports. MySQL, Redis, Mailpit and the apps are reachable only on the Compose network.
- `migrate` applies pending Prisma migrations and exits; `api` and `worker` start only after it succeeds.
- Every container runs as a non-root user: `api` and `worker` as `node` (1000), Caddy as `caddy`, listening on 8080/8443 inside the container; MySQL, Redis and the backup job as their own users; Mailpit as `nobody`.
- The API trusts `X-Forwarded-For` only from private addresses (`TRUST_PROXY=true`), so rate limits and audit entries see the real client IP.
- The Compose project is named `flowforge-prod`, so it never shares volumes with the development stack.

## First setup on a server

1. A Linux VPS with Docker Engine and the Compose plugin, a DNS `A` record for your domain pointing to it, and ports 80 and 443 open.
2. Create the deploy directory and the settings file:

   ```sh
   sudo mkdir -p /opt/flowforge && sudo chown "$USER" /opt/flowforge && cd /opt/flowforge
   # copy infrastructure/deploy/.env.production.example here as .env.production, then:
   chmod 600 .env.production
   openssl rand -base64 32   # once each for JWT_ACCESS_SECRET and ENCRYPTION_KEY
   mkdir -p backups && sudo chown 999:999 backups   # the backup job runs as uid 999
   ```

   Keep a copy of `ENCRYPTION_KEY` outside the server: without it, stored credentials cannot be decrypted.

3. If the GHCR packages are private, log the server in once: `docker login ghcr.io` with a token that has `read:packages`.
4. In the GitHub repository, add:
   - variables `DEPLOY_HOST`, `DEPLOY_USER` and optionally `DEPLOY_PATH` (default `/opt/flowforge`);
   - secrets `DEPLOY_SSH_KEY` (a private key whose public key is in the server user's `authorized_keys`) and `DEPLOY_KNOWN_HOSTS` (output of `ssh-keyscan your-host`);
   - an environment named `production` (it can require approval before each deploy).
5. Run the **Deploy** workflow by hand once. Caddy obtains the certificate on the first request.
6. Optional demo account: `docker compose -f docker-compose.prod.yml --env-file .env.production exec api node dist/seed.js` (needs `DEMO_MODE=true`).

## Deploying

A push to `main` runs CI; when it passes, **Deploy** builds the four images, tags them with the commit (and `latest`), pushes them to `ghcr.io/<owner>/flowforge-*`, copies the Compose file to the server, sets `IMAGE_TAG` and runs `docker compose up -d --wait`. That is the whole deploy: one workflow run. Without `DEPLOY_HOST` the workflow only builds and pushes images.

**Rollback:** set `IMAGE_TAG` in `.env.production` to an earlier commit tag and run `docker compose -f docker-compose.prod.yml --env-file .env.production up -d`. Migrations only move forward; a rollback across a migration needs a backup restore.

## Backups

The `backup` service writes `flowforge-<UTC time>.sql.gz` to `BACKUP_DIR` once a day (first dump at start-up, after migrations) and deletes dumps older than `BACKUP_KEEP_DAYS`. Dumps use `--single-transaction`, so writers are not blocked. Copy the folder off the server as well (for example with `rsync` from another machine); a backup on the same disk does not survive losing the VPS.

### Restoring a backup

Into a fresh database (verified in Phase 15 by restoring a dump into a new database and comparing tables, rows and the migration history):

```sh
C="docker compose -f docker-compose.prod.yml --env-file .env.production"
$C stop api worker
gunzip -c backups/flowforge-20261218T030000Z.sql.gz | $C exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD"'
$C up -d
```

The dump contains `CREATE DATABASE IF NOT EXISTS flowforge`, so it also restores onto a new server after the first `up`. To inspect a backup without touching live data, rewrite the database name before piping it in, for example:

```sh
gunzip -c backups/flowforge-20261218T030000Z.sql.gz | sed 's/`flowforge`/`flowforge_restore`/g' | \
  $C exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD"'
```

## Mail in the demo

With `DEMO_MODE=true`, the Send Email node always delivers to the private Mailpit container (`DEMO_SMTP_HOST`, fixed in the Compose file), whatever its credential says, so workflow mail never leaves the server. Account mail (verification, reset, invitations) uses `SMTP_*`. By default that is Mailpit as well; the operator reads it through an SSH tunnel, and the seeded demo account is already verified. For open sign-ups, set a real provider in `SMTP_*`; workflow mail stays in Mailpit.

## Verified locally (Phase 15)

The four images were built from the Dockerfile and the stack was started with `DOMAIN=localhost`, with Caddy's internal certificate:

- migrations applied by `migrate`, all services healthy;
- the SPA, `/health/live` and `/api/v1/auth/login` served over HTTPS through Caddy, HTTP redirected to HTTPS, and HSTS, CSP and `X-Frame-Options` present;
- the processes in `api`, `worker`, `caddy`, `mysql`, `redis`, `backup` and `mailpit` ran as non-root users;
- a dump restored into a new database with the same tables, rows and migration history.

Not verified here: a public domain with a Let's Encrypt certificate and the SSH deploy job. Both need a server and repository settings that only the owner can provide.
