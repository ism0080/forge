import { defineConfig } from "oxlint";

import { profiles } from "./packages/oxlint-plugin/profiles.ts";

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc"],
  ignorePatterns: ["node_modules", "dist", "packages/oxlint-plugin"],
  jsPlugins: [
    {
      name: "forge",
      specifier: "./packages/oxlint-plugin/index.ts",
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
      files: ["packages/oxlint-plugin/{rules,shared}/**/*.ts"],
      rules: {
        complexity: "off",
      },
    },
    {
      files: [
        "packages/core/**/*.ts",
        "packages/db/**/*.ts",
        "packages/runtime/**/*.ts",
        "packages/cli/**/*.ts",
        "packages/sdk/**/*.ts",
        "packages/mcp/**/*.ts",
        "apps/server/**/*.ts",
        "apps/cloud/**/*.ts",
      ],
      rules: profiles.effect,
    },
    {
      files: [
        "packages/core/**/*.ts",
        "packages/db/**/*.ts",
        "packages/runtime/**/*.ts",
        "packages/sdk/**/*.ts",
      ],
      rules: profiles.architecture,
    },
    {
      files: ["packages/mcp/**/*.ts", "apps/cloud/**/*.ts", "apps/web/**/*.{ts,tsx}"],
      rules: {
        "forge/no-server-import": profiles.architecture["forge/no-server-import"],
      },
    },
    {
      files: ["apps/web/**/*.{ts,tsx}"],
      rules: profiles.react,
    },
  ],
  env: {
    builtin: true,
  },
});
