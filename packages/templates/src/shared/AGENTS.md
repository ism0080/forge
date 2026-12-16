# Agent guide

Conventions for working in this project. Read before making changes.

## Stack

- Vite + TypeScript (strict)
- pnpm for dependencies
- oxlint for linting, oxfmt for formatting, tsc for typechecking
- lefthook for git hooks
- Deployed with the Forge CLI — `forge.json` at the project root

## Commands

- `pnpm dev` — start the Vite dev server
- `pnpm build` — production build
- `pnpm lint` — oxlint (uses `oxlint.config.ts`)
- `pnpm format` — oxfmt
- `pnpm typecheck` — TypeScript check

Run `pnpm lint`, `pnpm typecheck`, and `pnpm exec oxfmt --check` before finishing a change.

## Conventions

- Strict TypeScript only. No `any`; avoid implicit `unknown` parameters or returns.
- Import with the `@/` alias, which maps to `src/`.

## Lint rules

`oxlint.config.ts` registers the `forge` plugin (`@ism0080/oxlint-plugin-forge`)
and enables its `core` profile:

- `core` — TypeScript anti-slop rules: no `array.filter().map()` chains, no
  object or `unknown` parameters/returns, no unsafe dictionary types, no silent
  type assertions (a safety comment is required), and more.

## Dependencies

The `@ism0080/*` packages (`forge-sdk`, `forge-vite-plugin`,
`oxlint-plugin-forge`) are published to the registry configured in `.npmrc`.
Install new dependencies with `pnpm add`.
