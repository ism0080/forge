import { defineConfig } from "oxlint";

import { profiles } from "./packages/tools/oxlint/profiles.ts";

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc"],
  ignorePatterns: ["node_modules", "dist", "tools"],
  jsPlugins: [
    {
      name: "forge",
      specifier: "./packages/tools/oxlint/index.ts",
    },
  ],
  categories: {
    correctness: "error",
  },
  rules: {
    complexity: "error",
    ...profiles.core,
  },
  overrides: [
    {
      files: ["packages/tools/oxlint/{rules,shared}/**/*.ts"],
      rules: {
        complexity: "off",
      },
    },
    {
      files: [
        "packages/core/**/*.ts",
        "packages/server/**/*.ts",
        "packages/cli/**/*.ts",
        "packages/sdk/**/*.ts",
        "packages/mcp/**/*.ts",
        "packages/cloud/**/*.ts",
      ],
      rules: profiles.effect,
    },
    {
      files: ["packages/core/**/*.ts", "packages/sdk/**/*.ts"],
      rules: profiles.architecture,
    },
    {
      files: ["packages/mcp/**/*.ts", "packages/cloud/**/*.ts"],
      rules: {
        "forge/no-server-import": profiles.architecture["forge/no-server-import"] ?? "error",
      },
    },
  ],
  env: {
    builtin: true,
  },
});
