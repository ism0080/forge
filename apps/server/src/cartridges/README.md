# Server cartridges: keep-or-cut guide

`apps/server/src/cartridges/index.ts` is the single import seam between the
Node adapter and its cartridges. `apps/server/src/main.ts` imports every
cartridge from that seam, and each cartridge directory under
`apps/server/src/cartridges/<name>/` owns one service port or adapter concern.

A cartridge is **cut** by replacing its provision at the seam with a runtime
no-op layer (when the port must still resolve), deleting its directory, and
removing only the environment variables it owns. A cartridge is **kept** when
the API contract or another required cartridge cannot build without its port.

## Current status

| Directory     | Cartridge                                                              | Port / concern                                          | Status                              |
| ------------- | ---------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------- |
| `app/`        | `NodeServicesCartridge` (`node-services`)                              | Node platform services (`FileSystem`, `Path`, …)        | **Required**                        |
| `cache/`      | `cacheCartridge`                                                       | `CacheService` (`InMemoryCacheLayer`)                   | Optional (consumed by `rate-limit`) |
| `db/`         | `SqliteNotesRepositoryLayer` / `NotesRepositoryLive`                   | `NotesRepository`                                       | **Required**                        |
| `http/`       | `RequestBodyLimitCartridge` (`request-body-limit`), `staticFilesLayer` | `HttpIncomingMessage.MaxBodySize`, static asset serving | Optional                            |
| `mail/`       | `mailCartridge`                                                        | `MailService`                                           | Optional / removable                |
| `queue/`      | `queueCartridge`                                                       | `QueueService`                                          | Optional / removable                |
| `rate-limit/` | `rateLimitCartridge`                                                   | `RateLimitMiddleware`, `RateLimitService`               | Optional (disable in place)         |
| `storage/`    | `storageCartridge`                                                     | `StorageService`                                        | Optional / removable                |

Auth (`AuthConfigService`, `AuthServiceLive`, `AuthMiddleware`) and logging
(`LoggingLayer`) are composed directly from `@app/runtime` in `main.ts`; they
are not cartridge directories and are required by the server.

## Canonical cut recipe (worked example: `mail`)

`mail` is the reference cut because `NoopMailLayer` from `@app/runtime` is a
true no-op: it discards `send(message)` with `Effect.void`, producing no logs,
console output, or side effects. (`MailConsoleLayer` is a real driver that logs
to `Effect.log`; it is not an "off" switch.)

1. **Swap the provision at the seam.**
   - In `apps/server/src/cartridges/index.ts`, remove `mailCartridge` from the
     export list (and delete the mail re-export block that points at
     `./mail/index.js`).
   - In `apps/server/src/main.ts`, remove `mailCartridge` from the
     `./cartridges/index.js` import and from the `RequiredServicesLive` merge.
     Replace its `RequiredServicesLive` entry with `NoopMailLayer` imported
     from `@app/runtime` (one line: `NoopMailLayer,`).
2. **Delete the cartridge directory** `apps/server/src/cartridges/mail/`.
3. **Delete only the environment variables that cartridge reads** from
   `.env.schema` and local env files: `MAIL_DRIVER`, `MAIL_FROM`,
   `RESEND_API_KEY`. Do not delete variables read by other layers.
4. **Run the check pipeline:**
   ```sh
   pnpm exec oxfmt
   pnpm lint
   pnpm typecheck
   pnpm test
   pnpm build
   ```

The same four steps apply to any removable cartridge below, with the
cartridge-specific seam edit, replacement layer, and env vars listed in its
entry. Also remove or update tests that import the deleted cartridge module.

## Per-cartridge keep-or-cut entries

### `app/` — KEEP (required)

- **Provides:** `NodeServicesCartridge` (`NodeServices.layer` from
  `@effect/platform-node`), exposing Node platform services such as
  `FileSystem` and `Path` used by `storage` and `db`.
- **Why required:** `StorageLive` and `NotesRepositoryLive` are built on top of
  `NodeServicesLive`; the server cannot boot without a platform implementation
  of those ports.
- **Cut:** Not removable. It could only be replaced with an equivalent platform
  layer, not no-oped.
- **Environment variables:** none.

### `cache/` — OPTIONAL (keep while `rate-limit` is enabled)

- **Provides:** `cacheCartridge`, wrapping `InMemoryCacheLayer`, exposing
  `CacheService` (`get`/`set`/`delete`/`clear`).
- **Why optional:** No API contract handler yields `CacheService`. The only
  current consumer is `rate-limit` (`RateLimitMiddlewareLayer` provides
  `CacheRateLimitLayer`, which yields `CacheService`).
- **Cut recipe:**
  1. If `rate-limit` is kept, replace `cacheCartridge.layer` in
     `RequiredServicesLive` with `InMemoryCacheLayer` from `@app/runtime`, and
     remove `cacheCartridge` from the `./cartridges/index.js` export and import.
     If `rate-limit` is also cut, simply remove `cacheCartridge` from both.
  2. Delete `apps/server/src/cartridges/cache/`.
  3. No cartridge-owned environment variables.
  4. Run the check pipeline above.
- **Environment variables:** none.

### `db/` — KEEP (required)

- **Provides:** `SqliteNotesRepositoryLayer` (`NotesRepository`), backed by
  `node:sqlite` (`DatabaseSync`) and `@app/db` migrations; also exports
  `applyMigrations`, `makeSqliteNotesRepository`, and `openSqliteDatabase`.
- **Why required:** `NotesHandler` in `@app/runtime` yields `NotesRepository`
  for every notes endpoint, so the API contract layer fails to build without a
  `NotesRepository` implementation.
- **Cut:** Not removable without replacing the `NotesRepository` port itself
  (or removing the notes endpoints from the contract).
- **Environment variables:** `DATABASE_PATH` (default `./data/app.db`;
  `serverConfig` in `@app/runtime` also reads it for the server config, so
  deleting the env var only removes the override).

### `http/` — OPTIONAL

- **Provides:**
  - `RequestBodyLimitCartridge` (`request-body-limit`), providing
    `HttpIncomingMessage.MaxBodySize` from `UPLOAD_MAX_BYTES` (default
    `10_000_000`). `MaxBodySize` is a `Context.Reference` with a default of
    `undefined`, so removing the layer is safe and simply leaves the body size
    uncapped by the reference.
  - `staticFilesLayer`, a helper (not a cartridge object) used by `StaticLive`
    in `main.ts` to serve the built PWA from `STATIC_DIR`.
  - Re-exports of the `rate-limit` symbols (`index.ts` currently re-exports
    them through `./http/index.js`).
- **Cut recipe:**
  1. Remove `RequestBodyLimitCartridge` from the `./cartridges/index.js` export
     and from `RequiredServicesLive` in `main.ts` if the body-size cap is not
     needed. If static serving is also dropped, remove `staticFilesLayer` from
     the export and remove `StaticLive` from `main.ts`. If `rate-limit` stays,
     repoint the rate-limit re-exports in `cartridges/index.ts` directly at
     `./rate-limit/index.js`.
  2. Delete `apps/server/src/cartridges/http/`.
  3. Delete `UPLOAD_MAX_BYTES` if it is set. `STATIC_DIR` is also read by
     `main.ts`/`serverConfig`; remove it only if static serving is gone too.
     (`UPLOAD_MAX_BYTES` is not currently declared in `.env.schema`; it is read
     via `Config.Number(...).withDefault(...)`.)
  4. Run the check pipeline above.
- **Environment variables:** `UPLOAD_MAX_BYTES` (cartridge); `STATIC_DIR` is
  read by `main.ts` for `staticFilesLayer` and by `serverConfig`.

### `mail/` — OPTIONAL / REMOVABLE (worked example)

- **Provides:** `mailCartridge` → `MailService` (`MailApi.send`). The driver is
  selected by `MAIL_DRIVER`:
  - `console`: `MailConsoleLayer` logs each message via `Effect.log`.
  - `resend`: `ResendMailLayer` sends through `HttpResendClientLayer` to
    `api.resend.com`.
- **Why optional:** No API contract handler currently yields `MailService`.
- **Cut recipe:** follow the canonical recipe above.
  1. Remove `mailCartridge` and the `./mail/index.js` re-exports from
     `cartridges/index.ts`; remove `mailCartridge` from the `main.ts` import and
     `RequiredServicesLive`, and add `NoopMailLayer` from `@app/runtime` in its
     place (one line).
  2. Delete `apps/server/src/cartridges/mail/`.
  3. Delete `MAIL_DRIVER`, `MAIL_FROM`, `RESEND_API_KEY`.
  4. Run the check pipeline above.
- **Replacement layer:** `NoopMailLayer` from `@app/runtime`
  (`packages/runtime/src/services/mail/noop.ts`). Its `send` discards the
  message and succeeds with `Effect.void`; it writes no logs and has no side
  effects.
- **Environment variables:** `MAIL_DRIVER`, `MAIL_FROM`, `RESEND_API_KEY`.

### `queue/` — OPTIONAL / REMOVABLE

- **Provides:** `queueCartridge` → `QueueService` (`QueueApi.enqueue`), a
  bounded in-process queue built by `makeInProcessQueueLayer` (default capacity
  `1024`), plus the `makeInProcessQueueLayer` factory.
- **Why optional:** No API contract handler currently yields `QueueService`.
- **Cut recipe:**
  1. Remove `queueCartridge` (and `makeInProcessQueueLayer`) from the
     `./cartridges/index.js` export and from the `main.ts` import and
     `RequiredServicesLive` merge. If any consumer still needs `QueueService`,
     provide `NoopQueueLayer` from `@app/runtime` in its place (note:
     `NoopQueueLayer` logs `queue.noop` on enqueue, unlike the silent mail
     no-op).
  2. Delete `apps/server/src/cartridges/queue/`.
  3. No cartridge-owned environment variables.
  4. Update/remove `apps/server/tests/queue.test.ts` imports and run the check
     pipeline above.
- **Environment variables:** none.

### `rate-limit/` — OPTIONAL (disable in place)

- **Provides:** `rateLimitCartridge` → global `RateLimitMiddleware`, backed by
  `RateLimitService` and `RateLimitConfigService` (`RateLimitConfigLayer`,
  merged in `main.ts`). It depends on `CacheService`.
- **Disable without code removal:** set
  `DISABLED_CARTRIDGES=rate-limit` (declared in `.env.schema`).
  `main.ts` parses the comma-separated list with `parseDisabledCartridges` and
  swaps the cartridge for `Layer.empty` via `optionalCartridge`. No files need
  to be deleted for this path.
- **Full cut (if you want the directory gone):**
  1. Remove `optionalCartridge(rateLimitCartridge, disabled)` from
     `MiddlewareLive` and `RateLimitConfigLayer` from `RequiredServicesLive` in
     `main.ts`; remove the corresponding imports and the `./rate-limit/index.js`
     (or `./http/index.js`) re-exports from `cartridges/index.ts`.
  2. Delete `apps/server/src/cartridges/rate-limit/`. (`cache` then has no
     remaining consumer and can be cut as well.)
  3. Delete `RATE_LIMIT_MAX_REQUESTS` and `RATE_LIMIT_WINDOW_MS`; delete
     `DISABLED_CARTRIDGES` if nothing else uses optional-cartridge disabling.
  4. Run the check pipeline above.
- **Environment variables:** `RATE_LIMIT_MAX_REQUESTS`,
  `RATE_LIMIT_WINDOW_MS`, and `DISABLED_CARTRIDGES` (read in `main.ts`).

### `storage/` — OPTIONAL / REMOVABLE

- **Provides:** `storageCartridge` → `StorageService` (`StorageApi`:
  `putObject`, `getObject`, `listKeys`, `deletePrefix`), selected by
  `STORAGE_DRIVER`:
  - `local`: `LocalFileStorageLayer` rooted at `STORAGE_ROOT`.
  - `s3`: `S3StorageLayer` over `@distilled.cloud/s3` using the `S3_*`
    settings.
- **Why optional:** No API contract handler currently yields `StorageService`.
  There is no shipped no-op `StorageService` layer, so if a future handler needs
  the port, provide a no-op/alternative layer before cutting.
- **Cut recipe:**
  1. Remove `storageCartridge` (and `LocalFileStorageLayer`) from the
     `./cartridges/index.js` export; remove `storageCartridge` from the
     `main.ts` import, remove `StorageLive`, and remove it from
     `RequiredServicesLive`.
  2. Delete `apps/server/src/cartridges/storage/`.
  3. Delete `STORAGE_DRIVER`, `STORAGE_ROOT`, `S3_ENDPOINT`, `S3_BUCKET`,
     `S3_REGION`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`.
  4. Run the check pipeline above.
- **Environment variables:** `STORAGE_DRIVER`, `STORAGE_ROOT`, `S3_ENDPOINT`,
  `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.

## Cloudflare parity (cross-reference only)

The Cloudflare adapter in `apps/cloud/` has its own cartridges under
`apps/cloud/src/cartridges/` (notes, storage, cache, queue) wired in
`apps/cloud/src/worker.ts`, with resources provisioned by `AppStack` in
`apps/cloud/src/stack.ts` (D1, R2, KV, Queue). It does not use this Node seam.

On Cloudflare, absence of an optional binding already degrades at runtime:

- `cacheCartridge` falls back to `InMemoryCacheLayer` when `env.CACHE` is
  undefined.
- `queueCartridge` falls back to `NoopQueueLayer` when `env.QUEUE` is
  undefined.
- Notes and storage bindings (`env.DB`, `env.STORAGE`) are required by their
  cartridges.

Cloud "removal" therefore means deleting the resource binding from the
`AppStack` in `apps/cloud/src/stack.ts` (and the optional field in
`apps/cloud/src/env.ts` where applicable), rather than swapping a layer in
`main.ts`. Keep that stack in sync if you cut an equivalent Node cartridge so
both adapters provision the same set of services.
