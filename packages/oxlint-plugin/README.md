# @app/oxlint-plugin

Reusable Oxlint rules for Forge projects. Rules are grouped into `architecture`, `core`, `effect`,
`react`, and `xstate` profiles.

JavaScript plugins must be registered separately from their rules. Use an explicit alias so rule
names remain stable if the package name changes:

```ts
import { defineConfig } from "oxlint";
import { profiles } from "@app/oxlint-plugin/profiles";

export default defineConfig({
  jsPlugins: [
    {
      name: "forge",
      specifier: "@app/oxlint-plugin",
    },
  ],
  rules: {
    ...profiles.core,
    ...profiles.effect,
  },
});
```

JSON configuration can register the plugin and enable individual rules:

```json
{
  "jsPlugins": [
    {
      "name": "forge",
      "specifier": "@app/oxlint-plugin"
    }
  ],
  "rules": {
    "forge/no-direct-fetch": "error"
  }
}
```

Use `allRules` to enable every rule, or `profile(name, namespace)` when the plugin is registered
under a custom alias. Oxlint JavaScript plugin support is currently alpha, so compatibility is
verified against the package's declared Oxlint peer range.

## Architecture boundaries

The `architecture` profile keeps shared library packages (`packages/*`) independent of deployable
app packages (`apps/*`):

- `forge/no-server-import` rejects imports of `@app/server`, `@app/cloud`, and
  relative paths resolving into `apps/server`, `apps/cloud`, or the legacy `packages/server`.
- `forge/no-node-runtime-import` rejects `node:*` runtime imports in shared code.

This package itself lives at `packages/oxlint-plugin`.
