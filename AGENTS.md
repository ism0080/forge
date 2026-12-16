# Agent guide

Conventions for working in this project. Read before making changes.

## Stack

- Vite + TypeScript (strict)
- Tailwind CSS v4
- pnpm for dependencies
- oxlint for linting, oxfmt for formatting, tsc for typechecking
- Deployed with the Forge CLI — `forge.json` at the project root

The PWA reference app (`apps/web`) adds React 19, TanStack Query and TanStack
Router, shadcn/ui components on Base UI, and vite-plugin-pwa.

## Package boundaries

Dependencies flow one direction; nothing imports "up":

- `packages/core` — schemas, the `HttpApi` contract
  (`@ism0080/forge-core/api`), and the MCP/CLI capability projections.
  Depends on `effect` only.
- `packages/runtime` — ports and `HttpApiBuilder` handlers over the contract;
  serves `/openapi.json`. Adapters build on this.
- `packages/sdk`, `packages/mcp`, `packages/vite-plugin` — consume `core`
  only; the SDK and MCP never depend on `runtime` or the apps.
- `packages/cli` — composes `core`, `sdk`, and `mcp`; never imports `runtime`
  or the apps.
- `packages/oxlint-plugin` — standalone; no workspace dependencies.
- `apps/server` (Node) and `apps/cloud` (Cloudflare/Alchemy) — the two
  adapters over `core` + `runtime`; both must implement the same ports.
- `apps/web` — living reference consumer; uses only the SDK.

## How a capability change flows

Adding or changing an endpoint follows the contract outward:

1. `packages/core` — contract: schemas, tagged errors, the `HttpApi` endpoint,
   and the MCP/CLI projection.
2. `packages/runtime` — handler logic and any new service port.
3. `apps/server` — Node cartridge implementation (SQLite, filesystem).
4. `apps/cloud` — Cloudflare parity implementation (D1, R2).
5. `packages/sdk` — client surface and typed `ForgeApiError` mapping.
6. `packages/mcp` — tool projection, when the capability is agent-exposed.
7. `packages/cli` — command surface, when it is human-exposed.
8. Tests in every touched package; update `README.md` and `skills/forge/`
   for user-facing changes.

A contract change that skips an adapter breaks parity between local and cloud.
Not every change touches every layer — a handler fix may stop at step 2 — but
contract changes never do.

## Commands

- `pnpm dev` — start the Vite dev server
- `pnpm build` — production build
- `pnpm lint` — oxlint (uses `oxlint.config.ts`)
- `pnpm format` — oxfmt
- `pnpm typecheck` — TypeScript check
- `pnpm env:check` — validate `/env.schema` with varlock

Run `pnpm lint`, `pnpm typecheck`, and `pnpm env:check` before finishing a change.

## Conventions

- Strict TypeScript only. No `any`; avoid implicit `unknown` parameters or returns.
- Import with the `@/` alias, which maps to `src/`.
- UI components live in `src/components/ui/` and are owned by this project
  (shadcn-style copy-in). Edit them in place; do not add wrapper components.
- Merge classes with `cn()` from `@/lib/utils`.
- Dark mode is driven by `prefers-color-scheme` via CSS variables in `src/globals.css`.

## Environment

Environment variables are declared in the root `.env.schema` and resolved with
[varlock](https://varlock.dev). The schema is the single source of truth — keep
it accurate and never put secret values in it. Local overrides go in `.env.local`
(git-ignored); process env vars always win. The server imports
`varlock/auto-load`, so env is validated and injected at boot.

## Lint rules

`oxlint.config.ts` registers the `forge` plugin (`@ism0080/oxlint-plugin-forge`)
and enables its profiles:

- `core` — TypeScript anti-slop rules: no `array.filter().map()` chains, no
  object or `unknown` parameters/returns, no unsafe dictionary types, no silent
  type assertions (a safety comment is required), and more.
- `react` (PWA template) — `forge/no-fixed-height-on-content`: content-bearing
  elements must size themselves from line-height and padding. Use `min-h-*` or
  the approved control heights (`h-6 h-8 h-9 h-10`, `size-3 size-4 size-6
  size-8 size-9 size-10`). Do not disable rules to work around violations.

## Versioning

Every published `@ism0080/*` package shares one version. Any change under
`packages/**` must bump them all before committing: run `pnpm version:all`
(patch by default; `pnpm version:all minor` for a minor). `pnpm test` enforces
this — it fails if the versions drift, or if packages changed since the last
`vX.Y.Z` tag without a bump.

## Dependencies

The `@ism0080/*` packages (`forge-sdk`, `forge-vite-plugin`,
`oxlint-plugin-forge`) are published to the registry configured in `.npmrc`.
Install new dependencies with `pnpm add`.
