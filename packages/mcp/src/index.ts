import { readFileSync } from "node:fs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Schema } from "effect";
import { createAppMcpServer } from "./server.js";
import type { AppMcpServerOptions } from "./server.js";

export * from "./server.js";
export * from "./tools.js";
export * from "./http.js";

const PackageJsonSchema = Schema.Struct({ version: Schema.String });

const { version: SERVER_VERSION } = Schema.decodeSync(Schema.fromJsonString(PackageJsonSchema))(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

export const startAppMcpStdioServer = async (options: AppMcpServerOptions): Promise<void> => {
  const server = createAppMcpServer({
    ...options,
    version: options.version ?? SERVER_VERSION,
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  await new Promise<void>((resolve) => {
    let closing = false;
    const finish = () => {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      resolve();
    };
    const onSignal = () => {
      if (closing) {
        return;
      }
      closing = true;
      void server.close().then(finish, finish);
    };
    server.onclose = finish;
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
  });
};
