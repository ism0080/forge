# App Template

A local-first PWA, API, CLI, and MCP template. One Effect-based HTTP contract
powers a Node server (local/Docker) and a Cloudflare Worker (Alchemy: Worker +
D1 + R2), while the React PWA, CLI, and MCP server consume the same contract.
The CLI and MCP tools are projected automatically from `@app/core/api`, so new
endpoints appear in every surface without manual wiring.

## Workspace layout

- `packages/core` — `APP_CONFIG` (`src/app-config.ts`), shared Effect schemas and
  tagged errors, the `HttpApi` contract (`@app/core/api`), and MCP/CLI
  capability projections (`@app/core/capabilities`).
- `packages/db` — Drizzle SQLite schema and ordered SQL migrations applied by
  both adapters.
- `packages/runtime` — runtime-agnostic ports (`AuthService`, `QueueService`,
  `CacheService`, mail, storage, notes), `HttpApiBuilder` handlers, middleware
  (`RequestIdMiddleware`, CORS, rate limiting, auth), and static asset helpers.
  Serves `/openapi.json`.
- `packages/sdk` — typed client (`createClient`) and `AppApiError` mapping.
- `packages/mcp` — stdio MCP server, stateless Streamable HTTP MCP handler
  (`@app/mcp/http`), and tool handlers backed by the contract.
- `packages/cli` — the `app` CLI: dynamic `<group> <endpoint>` commands plus
  built-in `mcp` and `cloud` commands.
- `packages/oxlint-plugin` — oxlint rules and profiles used by this repo.
- `apps/server` — Node adapter (`NodeHttpServer`, `node:sqlite`, local/S3
  storage, mail, cache, in-process queue, rate limiting, static PWA serving).
- `apps/cloud` — Cloudflare adapter: Alchemy stack with Worker, D1, R2, KV,
  and Queues wired to `@app/runtime`.
- `apps/web` — living React 19 PWA reference app using `@app/sdk`, TanStack
  Query/Router, Tailwind CSS v4, shadcn/ui, and vite-plugin-pwa.
- `apps/server/Dockerfile` + `docker-compose.yml` — single container serving the
  PWA at `/` and the API at `/api/*`, MCP at `/mcp`, and `/health` on port
  `8787`.
- `AGENTS.md` — step-by-step app-generation playbook for AI agents and humans.

## Requirements

- Node.js 26+
- pnpm 12+
- Docker + Docker Compose (optional, for the local container deploy)

## Quickstart

```bash
pnpm install
pnpm dev
```

`pnpm dev` runs the API (`http://localhost:8787`) and the Vite web app
(`http://localhost:5173`) together. Vite proxies `/api` and `/health` to the
API. Environment variables come from `.env.schema` and are validated by
[varlock](https://varlock.dev); put local overrides or secrets in `.env.local`
(git-ignored).

```bash
pnpm env:check   # validate the environment schema
pnpm db:generate # generate SQL migrations after editing packages/db/src/schema.ts
```

API endpoints currently include:

- `GET /health` — `{ "healthy": true }`
- `GET /openapi.json` — OpenAPI document titled from `APP_CONFIG.name`
- `POST /mcp` — stateless Streamable HTTP MCP endpoint (JSON-RPC, JSON responses)
- `GET /api/notes`, `POST /api/notes`
- `GET /api/notes/:id`, `PATCH /api/notes/:id`, `DELETE /api/notes/:id`

## Local Docker deploy

```bash
docker compose up --build
```

Open `http://localhost:8787`: the single `app` container serves the built PWA at
`/` and the API at `/api/*` plus `/health`. SQLite data persists in the
`app-data` volume at `/app/data`. Compose layers in `.env.local` when present;
non-secret defaults live in `.env.schema`.

If dependencies changed:

```bash
docker compose build --no-cache app
docker compose up --force-recreate
```

## Cloudflare deploy

The Cloudflare adapter is an Alchemy 2 stack (`apps/cloud`) with a Worker, D1
database, R2 bucket, KV namespace, and Queue. Names default to `APP_CONFIG.cloud`
(`AppTemplate`, `app-template`, `app-template-db`, `app-template-bucket`,
`app-template-cache`, `app-template-queue`). A KV-backed cache cartridge and
Cloudflare Queues cartridge (with `handleQueue` batch processing) implement the
same `CacheService` and `QueueService` ports as the Node adapter.

```bash
pnpm cloud:plan      # build web + CLI, preview stack changes
pnpm deploy:cloud    # build web + CLI, deploy the stack
pnpm cloud:destroy   # build CLI, destroy the deployed stack
```

You can also drive Alchemy directly through the CLI:

```bash
node packages/cli/dist/index.js cloud dev
node packages/cli/dist/index.js cloud plan --stack ./alchemy.run.ts --stage preview
```

The deployed Worker serves the PWA assets from R2/static assets and the API
routes from the shared contract. Set `API_TOKEN`, `SESSION_SECRET`, or
`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD` (for example in `.env.local` or the
process environment) to require authentication on `/api/*` and `/mcp`.

## CLI usage

Build the CLI and run it with Node:

```bash
pnpm --filter @app/cli build
node packages/cli/dist/index.js --help
```

Every `Api` endpoint is projected automatically into a `<group> <endpoint>`
command, alongside the built-in `mcp` and `cloud` commands:

```bash
node packages/cli/dist/index.js health get
node packages/cli/dist/index.js notes list
node packages/cli/dist/index.js notes get --id <note-id>
node packages/cli/dist/index.js notes create --payload '{"title":"Hi","body":"..."}'
node packages/cli/dist/index.js notes update --id <note-id> --payload '{"title":"Done"}'
node packages/cli/dist/index.js notes delete --id <note-id>
```

Projected commands accept:

- `--base-url` — API base URL (defaults to `API_BASE_URL` env or
  `http://localhost:8787`)
- `--token` — bearer token (defaults to `API_TOKEN` env)
- `--params` — JSON object of path parameters (individual path-parameter flags
  such as `--id` are also available and take precedence when both are supplied)
- `--query` — JSON object of query parameters
- `--payload` — JSON request body

Responses are printed as formatted JSON to stdout.

## MCP usage

```bash
node packages/cli/dist/index.js mcp
node packages/cli/dist/index.js mcp --base-url http://localhost:8787 --token <token>
```

`mcp` starts a stdio MCP server named from `APP_CONFIG.slug`. Its tools mirror
`@app/core/api` one-for-one (`health.get`, `notes.list`, `notes.get`,
`notes.create`, `notes.update`, `notes.delete`) and call the same HTTP API.
`--base-url` and `--token` override `API_BASE_URL` / `API_TOKEN`.

### Remote MCP over Streamable HTTP (`POST /mcp`)

Both adapters also expose the same tools over a stateless MCP Streamable HTTP
endpoint at `POST /mcp` (JSON responses only — no sessions or long-lived SSE
streams; `GET /mcp` returns `405`). Tool calls run in-process against the same
routes and services as the HTTP API, so there is no loopback request.

Use the local Node/Docker URL or the deployed Cloudflare Worker URL:

```json
{
  "mcpServers": {
    "app-template": {
      "type": "http",
      "url": "http://localhost:8787/mcp",
      "headers": {
        "Authorization": "Bearer <API_TOKEN>"
      }
    }
  }
}
```

For Cloudflare, replace the URL with `https://<worker>.workers.dev/mcp`. The
`Authorization` header is optional when `API_TOKEN` is unset and required when
`API_TOKEN` is configured (the incoming bearer token is validated by the shared
`AuthMiddleware` and forwarded to in-process API calls). Clients must send
`Accept: application/json, text/event-stream` and
`Content-Type: application/json` on `POST /mcp` per the MCP Streamable HTTP
specification.

## Auth: API_TOKEN, sessions, and Cloudflare Access

Authentication is open in local development only when `API_TOKEN`,
`SESSION_SECRET`, and Cloudflare Access (`CF_ACCESS_TEAM_DOMAIN` plus
`CF_ACCESS_AUD`) are all unset. When any provider is configured, `/api/*` and
`/mcp` requests must authenticate through one of them (checked in this order):

1. `Authorization: Bearer <API_TOKEN>` -> `{ id: "api-token", provider: "token" }`.
2. Signed `app_session` HTTP-only cookie (HMAC-SHA256 with `SESSION_SECRET`) ->
   `{ id, email?, provider: "session" }`. Helpers: `createSessionToken`,
   `verifySessionToken`, `formatSessionCookie`, `clearSessionCookie`.
3. `Cf-Access-Jwt-Assertion` RS256 JWT verified against Cloudflare Access JWKS
   for `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` -> `{ id, email?,
   provider: "cloudflare-access" }`.

The shared `AuthMiddleware` enforces the configured providers, and
`AuthService` exposes `resolveUser(request)` / `requireUser(request)` for
handlers. Web SDK passes `token` to `createClient({ baseUrl, token })`; CLI /
MCP use `--token` or `API_TOKEN`. Docker layers `.env.local`; Cloudflare
`AppStack` forwards the auth variables from the process environment to the
Worker env when set. `/health`, `/openapi.json`, and the static PWA remain
accessible without authentication.

## Customizing this template

Edit `APP_CONFIG` in `packages/core/src/app-config.ts` to set the app name,
slug, description, theme color, and Cloudflare resource names. It is wired into
the OpenAPI title, MCP server name, CLI name/description, Vite PWA manifest, and
Cloudflare stack defaults.

For the full step-by-step recipe to add a new app domain (Drizzle schema ->
`pnpm db:generate` -> `@app/core` contract -> `@app/runtime` port/handlers ->
Node SQLite + Cloudflare D1 parity -> `@app/sdk` -> `apps/web` UI), follow
[`AGENTS.md`](./AGENTS.md). CLI and MCP projections update automatically once a
group is added to `@app/core/api`.

## Commit gate and verification

`lefthook.yml` runs lint, typecheck, `oxfmt --check`, `pnpm effect:canary`, and
the VCS command policy on pre-commit (install once with
`pnpm exec lefthook install`). Verify manually with:

```bash
pnpm exec oxfmt
pnpm exec oxfmt --check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm effect:canary
pnpm env:check
```
