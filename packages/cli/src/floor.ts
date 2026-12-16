export interface FloorFile {
  readonly path: string;
  readonly content: string;
}

const GITIGNORE = `.DS_Store
node_modules
dist
*.log
`;

const NPMRC = `@ism0080:registry=http://localhost:4873
`;

const AGENTS_MD = `# Agent guide

Conventions for working in this project. Read before making changes.

## Stack

- Vite + TypeScript (strict)
- pnpm for dependencies
- oxlint for linting, oxfmt for formatting, tsc for typechecking
- lefthook for git hooks
- Deployed with the Forge CLI — \`forge.json\` at the project root

## Commands

- \`pnpm dev\` — start the Vite dev server
- \`pnpm build\` — production build
- \`pnpm lint\` — oxlint (uses \`oxlint.config.ts\`)
- \`pnpm format\` — oxfmt
- \`pnpm typecheck\` — TypeScript check

Run \`pnpm lint\`, \`pnpm typecheck\`, and \`pnpm exec oxfmt --check\` before finishing a change.

## Conventions

- Strict TypeScript only. No \`any\`; avoid implicit \`unknown\` parameters or returns.
- Import with the \`@/\` alias, which maps to \`src/\`.

## Lint rules

\`oxlint.config.ts\` registers the \`forge\` plugin (\`@ism0080/oxlint-plugin-forge\`)
and enables its \`core\` profile:

- \`core\` — TypeScript anti-slop rules: no \`array.filter().map()\` chains, no
  object or \`unknown\` parameters/returns, no unsafe dictionary types, no silent
  type assertions (a safety comment is required), and more.

## Dependencies

The \`@ism0080/*\` packages (\`forge-sdk\`, \`forge-vite-plugin\`,
\`oxlint-plugin-forge\`) are published to the registry configured in \`.npmrc\`.
Install new dependencies with \`pnpm add\`.
`;

const LEFTHOOK_YML = `pre-commit:
  parallel: true
  commands:
    lint:
      run: pnpm lint
    typecheck:
      run: pnpm typecheck
    format-check:
      run: pnpm exec oxfmt --check
`;

const OXLINT_CONFIG = `import { defineConfig } from "oxlint";
import { profiles } from "@ism0080/oxlint-plugin-forge/profiles";

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc"],
  jsPlugins: [
    {
      name: "forge",
      specifier: "@ism0080/oxlint-plugin-forge",
    },
  ],
  categories: {
    correctness: "error",
  },
  rules: {
    complexity: "error",
    "no-unused-vars": "error",
    ...profiles.core,
  },
  env: {
    builtin: true,
  },
});
`;

const TSCONFIG = `{
  "extends": "@total-typescript/tsconfig/bundler/dom/app",
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@/*": ["./src/*"]
    }
  },
  "exclude": ["dist", "node_modules"]
}
`;

const VITE_CONFIG = `import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { forgePlugin } from "@ism0080/forge-vite-plugin";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  plugins: [forgePlugin()],
});
`;

const MAIN_TS = `/// <reference types="@ism0080/forge-vite-plugin/client" />
import { apiBaseUrl, siteId } from "virtual:forge";
import { createClient } from "@ism0080/forge-sdk";

const client = createClient({ baseUrl: apiBaseUrl, siteId });
console.log("Forge site:", siteId, apiBaseUrl, client);
`;

const indexHtml = (siteId: string): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${siteId}</title>
  </head>
  <body>
    <h1>${siteId}</h1>
    <p>Powered by Forge.</p>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`;

const packageJson = (siteId: string, forgeVersion: string): string => `{
  "name": "${siteId}",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "lint": "oxlint",
    "format": "oxfmt",
    "typecheck": "tsc -b"
  },
  "dependencies": {
    "@ism0080/forge-sdk": "^${forgeVersion}"
  },
  "devDependencies": {
    "@ism0080/forge-vite-plugin": "^${forgeVersion}",
    "@ism0080/oxlint-plugin-forge": "^${forgeVersion}",
    "@total-typescript/tsconfig": "^1.0.4",
    "lefthook": "^2.3.3",
    "oxfmt": "^0.83.0",
    "oxlint": "^1.82.0",
    "typescript": "^7.0.2",
    "vite": "^8.0.0"
  }
}
`;

export const createFloorFiles = (
  siteId: string,
  forgeVersion: string,
): ReadonlyArray<FloorFile> => [
  { path: ".gitignore", content: GITIGNORE },
  { path: ".npmrc", content: NPMRC },
  { path: "AGENTS.md", content: AGENTS_MD },
  { path: "lefthook.yml", content: LEFTHOOK_YML },
  { path: "oxlint.config.ts", content: OXLINT_CONFIG },
  { path: "index.html", content: indexHtml(siteId) },
  { path: "package.json", content: packageJson(siteId, forgeVersion) },
  { path: "tsconfig.json", content: TSCONFIG },
  { path: "vite.config.ts", content: VITE_CONFIG },
  { path: "src/main.ts", content: MAIN_TS },
];
