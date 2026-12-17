# Agent guide

Playbook for working in and extending this single-app template. Read before
making changes. An AI agent pointed at this repo with "make me X" should follow
the **Building a new app from this template** checklist below.

## Stack

- Vite + TypeScript (strict), Tailwind CSS v4, pnpm for dependencies
- React 19, TanStack Query and TanStack Router, shadcn/ui on Base UI, and
  vite-plugin-pwa in the `apps/web` reference app
- Effect 4 for the shared HTTP contract, runtime, SDK, CLI, and MCP server
- oxlint for linting, oxfmt for formatting, tsc for typechecking
- One Node server and one Cloudflare Worker adapter over the same contract
- Local Docker deploy (single container serving the PWA + API) or Cloudflare
  deploy through Alchemy

## Package boundaries

Dependencies flow one direction; nothing imports "up":

- `packages/core` — `APP_CONFIG` (`src/app-config.ts`, re-exported from the
  package root), schemas and tagged errors, the `HttpApi` contract
  (`@app/core/api`), and the MCP/CLI capability projections
  (`@app/core/capabilities`). Depends on `effect` only.
- `packages/db` — Drizzle SQLite schema (`src/schema.ts`) and generated
  migrations (`migrations/`), shared by the Node and Cloudflare adapters.
- `packages/runtime` — runtime-agnostic ports and `HttpApiBuilder` handlers over
  the contract; serves `/openapi.json`; middleware (`/api/*` and `/mcp` auth)
  and static asset helpers. Adapters build on this.
- `packages/sdk` — client surface (`createClient`) and typed `AppApiError`
  mapping; consumes `core` only.
- `packages/mcp` — stdio MCP server, stateless Streamable HTTP MCP handler
  (`@app/mcp/http`, `POST /mcp` on both adapters), and tool handlers projected
  from `core`; consumes `core` only and never depends on `runtime` or the apps.
- `packages/cli` — the `app` CLI; composes `core`, `sdk`, and `mcp`; projects
  every `Api` endpoint dynamically into subcommands; also has built-in `mcp`
  and `cloud` subcommands. Never imports `runtime` or the apps.
- `packages/oxlint-plugin` — standalone oxlint plugin; no workspace dependencies.
- `apps/server` — Node adapter (`NodeHttpServer`) with `node:sqlite` databases,
  local/S3 storage, mail, cache, rate limiting, and static PWA serving; should
  implement every runtime port.
- `apps/cloud` — Cloudflare adapter: an Alchemy 2 stack with Worker, D1, and R2
  wired to `@app/runtime` and `@app/db`; must implement the same ports as
  `apps/server`.
- `apps/web` — living PWA reference consumer; uses only `@app/sdk` and local UI
  components.

Because the CLI and MCP server project from `@app/core/api`, adding a domain
endpoint to the contract automatically exposes it as a CLI command and an MCP
tool. Do not hand-wire per-endpoint CLI or MCP commands.

## Building a new app from this template

Follow this checklist in order. Keep every layer in sync; a contract change
that skips an adapter breaks parity between local Node and Cloudflare.

1. **Brand and config (`APP_CONFIG`)** — edit
   `packages/core/src/app-config.ts` (`name`, `slug`, `description`,
   `themeColor`, and `cloud.stack` / `cloud.workerName` /
   `cloud.databaseName` / `cloud.bucketName`). `APP_CONFIG` feeds the OpenAPI
   title, MCP server name, CLI name and description, Vite PWA manifest, and
   Cloudflare stack defaults. Optionally update `apps/web/index.html` title.
2. **Data model (`@app/db`)** — define Drizzle SQLite tables in
   `packages/db/src/schema.ts`, then run `pnpm db:generate` to emit ordered SQL
   migrations into `packages/db/migrations/`. Both adapters apply these
   migrations (SQLite on `node:sqlite`, D1 in the Worker).
3. **Contract (`@app/core`)** — add Effect schemas, tagged errors with
   `httpApiStatus`, and an `HttpApiGroup` in `packages/core/src/groups/` with
   OpenAPI summary/description annotations for each endpoint. Register the group
   in `packages/core/src/api.ts`.
4. **Runtime and adapters** — add a service port (`Context.Service`) under
   `packages/runtime/src/services/` and an `HttpApiBuilder` handler under
   `packages/runtime/src/handlers/`, registered in
   `packages/runtime/src/handlers.ts`. Implement the port in `apps/server`
   (SQLite/`node:sqlite` via `@app/db` SQL) and `apps/cloud` (D1 parity), and
   wire the layers in `apps/server/src/main.ts` and
   `apps/cloud/src/worker.ts`. Update `packages/sdk` with typed client methods
   and `AppApiError` mapping.
5. **UI (`apps/web`)** — build routes/screens in `apps/web/src/routes/` using
   `createClient` from `@app/sdk` (provided through router context) with
   TanStack Query and TanStack Router. Reuse `src/components/ui/` shadcn
   components, merge classes with `cn()`, and use Tailwind tokens. **No manual
   CLI or MCP updates are needed**: every new `Api` endpoint automatically
   becomes `app <group> <endpoint>` (with `--base-url`, `--token`, `--params`,
   `--query`, `--payload`, and one `--<pathParam>` flag per path parameter) and
   an MCP tool.
6. **Tests and verification** — add tests in every touched package (core SDK
   and runtime tests, both adapter tests for contract changes, CLI projection
   tests). Run:
   - `pnpm exec oxfmt`
   - `pnpm exec oxfmt --check`
   - `pnpm lint`
   - `pnpm typecheck`
   - `pnpm test`
   - `pnpm build`
   - `pnpm effect:canary`
   - `pnpm env:check`

## Commands

- `pnpm dev` — run the API and Vite web app together
- `pnpm dev:api` — run only the API server through `varlock run`
- `pnpm db:generate` — generate SQL migrations from the Drizzle schema
- `pnpm build` — production build across the workspace
- `pnpm lint` — oxlint (uses `oxlint.config.ts`)
- `pnpm format` / `pnpm exec oxfmt --check` — format / format check
- `pnpm typecheck` — TypeScript check (zero Effect diagnostics allowed)
- `pnpm test` — Vitest suite
- `pnpm effect:canary` — verify Effect language-service diagnostics still fire
- `pnpm env:check` — validate `.env.schema` with varlock
- `pnpm deploy:cloud` — build web + CLI and deploy the Cloudflare stack
- `pnpm cloud:plan` / `pnpm cloud:destroy` — plan or destroy the Cloudflare stack
- `docker compose up --build` — build and run the single PWA + API container

## Conventions

- Strict TypeScript only. No `any`; avoid implicit `unknown` parameters or returns.
- Import workspace code through the package entrypoints (`@app/core`,
  `@app/core/api`, `@app/core/capabilities`, `@app/db`, `@app/runtime`,
  `@app/sdk`, `@app/mcp`) and use relative `.js` specifiers inside a package.
- In `apps/web`, import with the `@/` alias, which maps to `src/`.
- UI components live in `src/components/ui/` and are owned by this project
  (shadcn-style copy-in). Edit them in place; do not add wrapper components.
- Merge classes with `cn()` from `@/lib/utils`.
- Dark mode is driven by `prefers-color-scheme` via CSS variables in
  `src/globals.css`.
- Ports whose operation takes no inputs should expose `readonly list:
  Effect.Effect<...>` rather than a zero-argument function returning an Effect.

## Environment

Environment variables are declared in the root `.env.schema` and resolved with
[varlock](https://varlock.dev). The schema is the single source of truth — keep
it accurate and never put secret values in it. Local overrides go in `.env.local`
(git-ignored); process env vars always win. The server imports
`varlock/auto-load`, so env is validated and injected at boot. `pnpm dev` and
the Docker image layer in `.env.local` when present; the schema stays the single
source of truth.

## Auth

Auth is open for local development when `API_TOKEN`, `SESSION_SECRET`, and
Cloudflare Access (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`) are all unset.
When any is configured, `/api/*` and `/mcp` require one of: `Authorization:
Bearer <API_TOKEN>`, a signed `app_session` HTTP-only cookie (HMAC-SHA256,
`AuthService` session helpers), or a verified `Cf-Access-Jwt-Assertion` RS256
JWT (`CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD`). `AuthMiddleware` enforces the
providers and `AuthService` exposes `resolveUser` / `requireUser` for handlers;
`/health`, `/openapi.json`, and static PWA assets stay open. The remote MCP
endpoint is stateless Streamable HTTP at `POST /mcp` (JSON responses, no
sessions or SSE streams; `GET /mcp` returns `405`) and is mounted by both
`apps/server` and `apps/cloud` using the shared auth/CORS middleware and an
in-process API fetch. CLI and MCP accept `--token` or fall back to `API_TOKEN`;
the SDK accepts `token`.

## Cartridges and services

Shared ports live in `packages/runtime` and are wired by adapters:

- `AuthService` (`app/AuthService`) — session cookies, Cloudflare Access JWTs,
  and `API_TOKEN`, with `AuthServiceLive` and `AuthMiddleware`.
- `QueueService` (`app/QueueService`) — `enqueue(topic, payload)` with
  `NoopQueueLayer` fallback. Node uses `makeInProcessQueueLayer` (Effect Queue
  - scoped worker fiber) via the `queue` cartridge; Cloudflare uses
    `makeCloudflareQueueLayer` over a bound `Queue` plus `handleQueueBatch` /
    `handleQueue`.
- `CacheService` — Node uses the in-memory `cache` cartridge; Cloudflare uses
  the KV-backed `kvCacheLayer` cartridge.
- `RequestIdMiddleware` — assigns/echoes `x-request-id` and logs structured
  request outcomes on both adapters.

`AppStack` provisions Worker + D1 + R2 + KV + Queue and forwards `API_TOKEN`,
`SESSION_SECRET`, `CF_ACCESS_TEAM_DOMAIN`, and `CF_ACCESS_AUD` into `workerEnv`.
Node optional cartridges can be disabled through `DISABLED_CARTRIDGES`.

## Lint rules

`oxlint.config.ts` registers the `forge` plugin (`@app/oxlint-plugin`) and
enables its profiles:

- `core` — TypeScript anti-slop rules: no `array.filter().map()` chains, no
  object or `unknown` parameters/returns, no unsafe dictionary types, no silent
  type assertions (a safety comment is required), and more.
- `effect` — Effect rules for runtime, server, cloud, core, SDK, MCP, and CLI
  code (for example, no direct `fetch`, no global `JSON`, no `try/catch`).
- `architecture` — keeps shared packages free of `node:*` runtime imports and
  server/cloud imports.
- `react` (PWA template) — `forge/no-fixed-height-on-content`: content-bearing
  elements must size themselves from line-height and padding. Use `min-h-*` or
  the approved control heights (`h-6 h-8 h-9 h-10`, `size-3 size-4 size-6
  size-8 size-9 size-10`). Do not disable rules to work around violations.

## Dependencies

Workspace packages are private and linked via `workspace:*`; nothing is
published. Install new dependencies with `pnpm add`.
