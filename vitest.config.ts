import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@app/core/api": fileURLToPath(new URL("./packages/core/src/api.ts", import.meta.url)),
      "@app/core/capabilities": fileURLToPath(
        new URL("./packages/core/src/capabilities.ts", import.meta.url),
      ),
      "@app/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
      "@app/db": fileURLToPath(new URL("./packages/db/src/index.ts", import.meta.url)),
      "@app/runtime": fileURLToPath(new URL("./packages/runtime/src/index.ts", import.meta.url)),
      "@app/mcp/http": fileURLToPath(new URL("./packages/mcp/src/http.ts", import.meta.url)),
      "@app/mcp": fileURLToPath(new URL("./packages/mcp/src/index.ts", import.meta.url)),
      "@app/sdk": fileURLToPath(new URL("./packages/sdk/src/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["apps/*/tests/**/*.test.ts", "packages/*/tests/**/*.test.ts"],
  },
});
