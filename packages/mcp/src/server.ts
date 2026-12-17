import { APP_CONFIG } from "@app/core";
import type { McpToolDefinition } from "@app/core/capabilities";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { Option, Schema } from "effect";
import { createAppToolHandlers, decodeAppToolArguments } from "./tools.js";
import type { AppMcpToolHandler, AppMcpToolOptions } from "./tools.js";

export type AppMcpServerOptions = AppMcpToolOptions & {
  readonly version?: string;
};

export const DEFAULT_APP_MCP_SERVER_VERSION = "0.1.0";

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

export const createAppMcpServer = (options: AppMcpServerOptions): Server => {
  const handlers = createAppToolHandlers(options);
  const definitions = Array.from(handlers.values(), (handler) => handler.definition);
  const server = new Server(
    { name: APP_CONFIG.slug, version: options.version ?? DEFAULT_APP_MCP_SERVER_VERSION },
    {
      capabilities: { tools: {} },
      instructions: `Use the ${APP_CONFIG.name} capability tools to interact with the API.`,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: definitions.map((definition) => toMcpTool(definition)),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const handler: AppMcpToolHandler | undefined = handlers.get(request.params.name);
    if (handler === undefined) {
      return errorResult(`Unknown tool '${request.params.name}'`);
    }

    const rawArguments = request.params.arguments ?? {};
    const jsonArguments = Schema.decodeUnknownOption(Schema.Json)(rawArguments);
    if (Option.isNone(jsonArguments)) {
      return errorResult(`Invalid arguments for tool '${request.params.name}'`);
    }
    const decodedArguments = decodeAppToolArguments(jsonArguments.value);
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
