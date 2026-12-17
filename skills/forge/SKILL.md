---
name: forge
description: Helps develop and configure apps in the Forge monorepo. Use for forge.json, the Forge CLI (including MCP and Cloudflare commands), SDK (documents, typed Drizzle tables, uploads, webhooks, jobs), error handling, migrations, or the apps/web living PWA reference.
---

# Forge

## Quick start

1. Start the local stack: `docker compose up --build`
2. Configure `forge.json` at the project root
3. Build the site

Services: API at `http://localhost:8787`, NGINX at `http://localhost:8880`.

## Workspace layout

Forge shares one runtime and `HttpApi` contract across two adapters:

- `apps/server`: Node adapter (`NodeHttpServer`, `node:sqlite`, local-file storage, `varlock`, domain-colocated cartridges for db/jobs/storage/webhook).
- `apps/cloud`: Cloudflare adapter — Alchemy 2 stack with R2, D1, Worker, and Cron Trigger wired to `@app/runtime`.
- `apps/web`: living, typechecked, linted, and tested React 19 PWA reference app (replaces the old unchecked `pwa` template); use it for TanStack Router/Query, Tailwind v4, shadcn/ui, and Drizzle examples.
- `packages/core`: shared schemas, `HttpApi` (`@app/core/api`), and MCP/CLI capability projections.
- `packages/runtime`: runtime-agnostic ports, `HttpApiBuilder` handlers, `routes`, CORS, and typed `Cartridge` primitives.
- `packages/sdk`, `packages/mcp`, `packages/cli`, `packages/oxlint-plugin`.

## Workflows

### Create `forge.json`

`forge.json` lives at the project root:

```json
{
  "siteId": "demo",
  "entry": ".",
  "apiBaseUrl": "http://localhost:8787",
  "spa": true,
  "database": {
    "migrations": "drizzle"
  }
}
```

### Use the SDK

```ts
import { createClient } from "@app/sdk";

const client = createClient({
  baseUrl: "http://localhost:8787",
  siteId: "demo",
});

const posts = client.db.collection("posts");
await posts.create({ data: { title: "Hello" } });
```

Use `client.db.collection()` for schemaless documents. Use the Drizzle workflow below for typed SQLite tables.

### Search documents

Collection lists accept a `search` term that runs a full-text query over the document JSON:

```ts
const matches = await posts.list({ search: "hello world" });
```

The query goes through a SQLite FTS5 index kept in sync by triggers on create/update/delete. Each whitespace-separated term is quoted before matching, so user input cannot inject FTS operators.

### Upload assets

`client.upload` takes a path and base64 content, decodes it locally, and sends the raw bytes to `POST /api/upload` as `application/octet-stream` with `siteId`, `path`, and optional `contentType` in the query string:

```ts
const result = await client.upload({
  path: "assets/logo.svg",
  contentBase64: base64String,
  contentType: "image/svg+xml",
});
// result.key === "sites/demo/assets/logo.svg"
```

The server never decodes base64. Bodies larger than `UPLOAD_MAX_BYTES` (default 10 MB) are rejected with `413`. `path` is resolved inside the site's `sites/<siteId>/` prefix, and a provided `contentType` is recorded with the object (serving still infers content type from the file extension).

### Handle API errors

Server errors are typed `_tag`-discriminated bodies (`DocumentNotFoundError`, `VersionConflictError`, `JobNotFoundError`, `SchemaRowNotFoundError`, `InternalError`, ...). The promise-based SDK translates them into `ForgeApiError` with a stable `.code`:

```ts
try {
  await posts.get("missing");
} catch (error) {
  if (error instanceof ForgeApiError && error.code === "document not found") {
    // handle
  }
}
```

Codes include `"document not found"`, `"version conflict"`, `"job not found"`, `"row not found"`, and `"not found"`; invalid-input errors surface their server message as the code.

### Schedule jobs

Create cron jobs (5-field expressions evaluated in UTC) that fire through the webhook gateway:

```ts
const job = await client.jobs.create({
  name: "nightly-cleanup",
  schedule: "0 3 * * *",
  payload: { kind: "cleanup" },
});
// job.nextRunAt is an ISO timestamp; version starts at 1

await client.jobs.list(); // all jobs for the site
await client.jobs.get(job.id); // by id
await client.jobs.update(job.id, { enabled: false, expectedVersion: job.version });
await client.jobs.run(job.id); // run immediately
await client.jobs.delete(job.id, job.version + 1);
```

CLI equivalents: `forge jobs list` and `forge jobs run <job-id>`. A background runner scans for due jobs every `JOB_RUNNER_INTERVAL_MS` (default `30000`) while `JOB_RUNNER_ENABLED` (default `true`) is set. Each occurrence is forwarded through the webhook gateway using the same `EXTERNAL_API_URL` / `EXTERNAL_API_KEY` as `client.webhook`, and the job records `lastStatus`, `lastError`, and `runCount`.

### Use SQLite with Drizzle

The living reference app in `apps/web` shows the full setup. Install Drizzle in your app:

```bash
pnpm add drizzle-orm
pnpm add -D drizzle-kit
```

Define a schema containing Forge's four managed columns:

```ts
// src/db/schema.ts
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const todos = sqliteTable("todos", {
  id: text().primaryKey(),
  version: integer().notNull().default(1),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  title: text().notNull(),
  completed: integer({ mode: "boolean" }).notNull().default(false),
});
```

Forge generates `id`, initializes and increments `version`, and maintains the timestamps. Callers omit these fields from inserts and patches.

Configure Drizzle Kit:

```ts
// drizzle.config.ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
```

Set `database.migrations` in `forge.json`, then generate and apply migrations:

```bash
pnpm drizzle-kit generate
forge db push
```

Migration IDs come from paths under the configured directory, files are ordered lexicographically, and applied migration files must remain unchanged and present.

Pass the Drizzle table object to the SDK for inferred types and SQLite value conversion:

```ts
import { createClient } from "@app/sdk";
import { todos } from "./db/schema";

const client = createClient({ baseUrl: apiBaseUrl, siteId });
const todoTable = client.db.table(todos);

const created = await todoTable.insert({ title: "Ship PWA", completed: false });
const fetched = await todoTable.get(created.row.id);
const updated = await todoTable.update(created.row.id, { completed: true }, created.row.version);
await todoTable.delete(updated.row.id, updated.row.version);
```

Subscribe using the same table client:

```ts
const unsubscribe = todoTable.subscribe({
  onCreate: (row) => console.log("Created", row),
  onUpdate: (row) => console.log("Updated", row),
  onDelete: (id) => console.log("Deleted", id),
});
```

Current table operations are `get`, `insert`, `update`, `delete`, and `subscribe`. There is no typed list or arbitrary query API yet; use `client.db.collection()` when its list/filter API is sufficient.

Drizzle tables and `client.db.collection()` both use the same per-site SQLite database.

### Deploy to Cloudflare

The Cloudflare adapter lives in `apps/cloud`: an Alchemy 2 stack provisioning R2, D1, a Worker, and a Cron Trigger wired to `@app/runtime`.

```bash
forge cloud plan
forge cloud deploy
forge cloud destroy
forge cloud dev
```

`--stack` (alias `--config`) defaults to `./alchemy.run.ts`, and `--stage` selects the Alchemy stage. Both fall back to `cloud.stack` / `cloud.stage` in `forge.json`.

`forge cloud deploy` hosts the Forge API itself (Worker, R2, D1, Cron Trigger) - it does not deploy a site's assets. To run a site on Cloudflare, point the site's `apiBaseUrl` at the Worker URL: assets upload through the API into R2, and the Worker serves them at `/s/<siteId>/` with SPA fallback, the same contract as the Node adapter. Every asset request invokes Worker code that fetches from R2, and the `/s/<siteId>/` base path applies.

### Build a PWA

Assemble the PWA by copying from `apps/web` (the living reference):

- `vite.config.ts` - Tailwind v4 and vite-plugin-pwa.
- `src/db/schema.ts` - Drizzle tables with Forge's four managed columns (`id`, `version`, `createdAt`, `updatedAt`).
- `forge.json` with `"database": { "migrations": "drizzle" }` and `"entry": "dist"`.

Then `pnpm build` and `forge db push`.

### Use the MCP server

`forge mcp` starts a stdio MCP server projected from `@app/core/api` and backed by `@app/mcp`. Tools mirror the HTTP API capabilities (health, documents, tables, jobs, sites, plugins, uploads, webhooks).

```bash
forge mcp
forge mcp --base-url http://localhost:8787 --site-id demo
```

Without flags it reads `apiBaseUrl` and `siteId` from `forge.json`.

### Repository checks

`lefthook.yml` is the pre-commit gate and runs `pnpm lint`, `pnpm typecheck`, `oxfmt --check`, `pnpm effect:canary`, and the VCS command policy in parallel. `pnpm effect:canary` checks that Effect language-service diagnostics still fire in the patched TypeScript compiler. Install the hook with `pnpm exec lefthook install`; run it manually with `pnpm exec lefthook run pre-commit`.

Use [EXAMPLES.md](EXAMPLES.md) for migration limits, SQLite operations, troubleshooting context, and complete examples.
