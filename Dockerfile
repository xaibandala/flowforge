# syntax=docker/dockerfile:1.7
# One build, four images (docs/deployment/deployment.md):
#   api, worker  - Node runtime with production dependencies only, run as the `node` user
#   migrate      - applies Prisma migrations once per deploy, then exits
#   web          - Caddy serving the built SPA and proxying /api and /socket.io, as `caddy`

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/config/package.json packages/config/
COPY packages/database/package.json packages/database/
COPY packages/node-sdk/package.json packages/node-sdk/
COPY packages/nodes/package.json packages/nodes/
COPY packages/server-common/package.json packages/server-common/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/workflow-core/package.json packages/workflow-core/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm build:packages \
 && pnpm --filter @flowforge/api --filter @flowforge/worker --filter @flowforge/web build
# Self-contained folders with production dependencies; workspace packages are copied in.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @flowforge/api deploy --prod --legacy /out/api \
 && pnpm --filter @flowforge/worker deploy --prod --legacy /out/worker

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
USER node

FROM runtime AS api
COPY --from=build --chown=node:node /out/api ./
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]

FROM runtime AS worker
COPY --from=build --chown=node:node /out/worker ./
CMD ["node", "dist/main.js"]

FROM build AS migrate
RUN chown -R node:node /repo/packages/database
USER node
WORKDIR /repo/packages/database
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

FROM caddy:2-alpine AS web
RUN addgroup -S caddy && adduser -S -G caddy caddy \
 && mkdir -p /data /config && chown -R caddy:caddy /data /config
COPY infrastructure/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
USER caddy
EXPOSE 8080 8443
