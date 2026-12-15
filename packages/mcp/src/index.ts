import { readFileSync } from "node:fs";
import type { McpToolDefinition } from "@ism0080/forge-core/capabilities";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { Option, Schema } from "effect";
import { createForgeToolHandlers, decodeForgeToolArguments } from "./tools.js";
import type { ForgeMcpToolHandler, ForgeMcpToolOptions } from "./tools.js";

export type ForgeMcpServerOptions = ForgeMcpToolOptions;
export type {
  ForgeMcpFetch,
  ForgeMcpFetchRequest,
  ForgeMcpToolHandler,
  ForgeMcpToolOptions,
  ForgeToolArguments,
  ForgeToolStructuredContent,
} from "./tools.js";

const PackageJsonSchema = Schema.Struct({ version: Schema.String });

const { version: SERVER_VERSION } = Schema.decodeUnknownSync(
  Schema.fromJsonString(PackageJsonSchema),
)(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const encodeJsonValue = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const errorMessage = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }
  return String(cause);
};

const errorResult = (message: string): CallToolResult => ({
  content: [{ type: "text", text: message }],
  isError: true,
});

const requireMutableSchema = (schema: McpToolDefinition["inputSchema"]): Tool["inputSchema"] => ({
  ...schema,
  required: [...schema.required],
});

const toMcpTool = (definition: McpToolDefinition): Tool => ({
  name: definition.name,
  title: definition.title,
  description: definition.description,
  inputSchema: requireMutableSchema(definition.inputSchema),
  outputSchema: requireMutableSchema(definition.outputSchema),
});

export const createForgeMcpServer = (options: ForgeMcpServerOptions): Server => {
  const handlers = createForgeToolHandlers(options);
  const definitions = Array.from(handlers.values(), (handler) => handler.definition);
  const server = new Server(
    { name: "@ism0080/forge-mcp", version: SERVER_VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        "Use the Forge capability tools to inspect health, manage databases, tables, jobs, sites, plugins, uploads, and webhook forwarding.",
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: definitions.map((definition) => toMcpTool(definition)),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const handler: ForgeMcpToolHandler | undefined = handlers.get(request.params.name);
    if (handler === undefined) {
      return errorResult(`Unknown tool '${request.params.name}'`);
    }

    const rawArguments = request.params.arguments ?? {};
    const jsonArguments = Schema.decodeUnknownOption(Schema.Json)(rawArguments);
    if (Option.isNone(jsonArguments)) {
      return errorResult(`Invalid arguments for tool '${request.params.name}'`);
    }
    const decodedArguments = decodeForgeToolArguments(jsonArguments.value);
    if (Option.isNone(decodedArguments)) {
      return errorResult(`Invalid arguments for tool '${request.params.name}'`);
    }

    return handler.execute(decodedArguments.value).then(
      (structuredContent): CallToolResult => ({
        content: [{ type: "text", text: encodeJsonValue(structuredContent) }],
        structuredContent: { ...structuredContent },
      }),
      (cause: unknown): CallToolResult => errorResult(errorMessage(cause)),
    );
  });

  return server;
};

export const startForgeMcpStdioServer = async (options: ForgeMcpServerOptions): Promise<void> => {
  const server = createForgeMcpServer(options);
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
