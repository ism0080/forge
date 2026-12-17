FROM node:26-alpine AS base

WORKDIR /app
RUN npm install -g --ignore-scripts=false --no-fund --no-audit @nubjs/nub@0.9.0

# Every workspace manifest must be present for the frozen-lockfile install to
# validate; the deps stage links both the @app/server and @app/web dependency
# graphs (and, for prod-deps, only @app/server's production graph).
FROM base AS deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/cloud/package.json apps/cloud/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/runtime/package.json packages/runtime/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/mcp/package.json packages/mcp/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/oxlint-plugin/package.json packages/oxlint-plugin/package.json

RUN nub install --frozen-lockfile --filter @app/server... --filter @app/web... --include-workspace-root

FROM deps AS build

# Root tsconfigs are copied after install so the install does not try to
# resolve their `extends` targets before the dependencies exist.
COPY tsconfig.base.json tsconfig.json ./
COPY packages/core packages/core
COPY packages/db packages/db
COPY packages/runtime packages/runtime
COPY packages/sdk packages/sdk
COPY packages/mcp packages/mcp
COPY apps/server apps/server
COPY apps/web apps/web

RUN nub run --filter @app/core build
RUN nub run --filter @app/sdk build
RUN nub run --filter @app/db build
RUN nub run --filter @app/runtime build
RUN nub run --filter @app/mcp build
RUN nub run --filter @app/server build
RUN nub run --filter @app/web build

# Runtime only needs the emitted JS. Type declarations, declaration/source maps
# and incremental build info are compile-time artifacts we can drop.
RUN find packages/core/dist packages/db/dist packages/runtime/dist packages/mcp/dist apps/server/dist -type f \
      \( -name '*.d.ts' -o -name '*.d.ts.map' -o -name '*.js.map' -o -name '*.tsbuildinfo' \) \
      -delete

FROM base AS prod-deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/cloud/package.json apps/cloud/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/runtime/package.json packages/runtime/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/mcp/package.json packages/mcp/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/oxlint-plugin/package.json packages/oxlint-plugin/package.json

# nub 0.9.0 links node_modules into a per-user virtual store via absolute
# symlinks. Build that store under the node user's home so the runtime (which
# drops to `node`) can still resolve it.
ENV HOME=/home/node
ENV XDG_CACHE_HOME=/home/node/.cache

RUN nub install --prod --frozen-lockfile --ignore-scripts --filter @app/server...

FROM node:26-alpine AS runtime

# Never ship dev-time behaviour or pretty error stacks in production.
ENV NODE_ENV=production
WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/package.json ./package.json
COPY --from=prod-deps /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=prod-deps /app/packages/core/package.json ./packages/core/package.json
COPY --from=prod-deps /app/packages/db/package.json ./packages/db/package.json
COPY --from=prod-deps /app/packages/mcp/package.json ./packages/mcp/package.json
COPY --from=prod-deps /app/packages/runtime/package.json ./packages/runtime/package.json
COPY --from=prod-deps /app/apps/server/package.json ./apps/server/package.json

COPY --from=prod-deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=prod-deps /app/packages/runtime/node_modules ./packages/runtime/node_modules
COPY --from=prod-deps /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=prod-deps /app/packages/core/node_modules ./packages/core/node_modules
COPY --from=prod-deps /app/packages/mcp/node_modules ./packages/mcp/node_modules

# nub links node_modules into a per-user virtual store using absolute paths;
# the runtime must carry that store at the same path for the links to resolve.
COPY --from=prod-deps /home/node/.cache/nub/pm/store /home/node/.cache/nub/pm/store

COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/db/dist ./packages/db/dist
COPY --from=build /app/packages/db/migrations ./packages/db/migrations
COPY --from=build /app/packages/runtime/dist ./packages/runtime/dist
COPY --from=build /app/packages/mcp/dist ./packages/mcp/dist
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist

# Serve the built PWA at `/` alongside the API at `/api/*` and `/health`.
ENV STATIC_DIR=/app/apps/web/dist

# Environment schema resolved by `varlock/auto-load` at boot (loadPath "../../")
COPY .env.schema ./.env.schema

# `varlock/auto-load` shells out to the CLI, so keep its package-local bin on PATH
ENV PATH="/app/apps/server/node_modules/.bin:${PATH}"

# Writable root for STORAGE_ROOT/DATABASE_PATH (./data/storage and ./data/app.db).
# Creating it here with the right ownership lets a fresh named volume inherit it
# from the image.
RUN mkdir -p /app/data && chown -R node:node /app/data

USER node
ENV HOME=/home/node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/health || exit 1

CMD ["node", "apps/server/dist/main.js"]
