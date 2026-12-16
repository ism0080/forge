import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@ism0080/forge-core/api": fileURLToPath(
        new URL("./packages/core/src/api.ts", import.meta.url),
      ),
      "@ism0080/forge-core/capabilities": fileURLToPath(
        new URL("./packages/core/src/capabilities.ts", import.meta.url),
      ),
      "@ism0080/forge-core": fileURLToPath(
        new URL("./packages/core/src/index.ts", import.meta.url),
      ),
      "@ism0080/forge-runtime": fileURLToPath(
        new URL("./packages/runtime/src/index.ts", import.meta.url),
      ),
      "@ism0080/forge-mcp": fileURLToPath(new URL("./packages/mcp/src/index.ts", import.meta.url)),
      "@ism0080/forge-sdk": fileURLToPath(new URL("./packages/sdk/src/index.ts", import.meta.url)),
      "@ism0080/forge-templates": fileURLToPath(
        new URL("./packages/templates/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: ["apps/*/tests/**/*.test.ts", "packages/*/tests/**/*.test.ts"],
  },
});
