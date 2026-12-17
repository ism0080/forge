import { startAppMcpStdioServer } from "@app/mcp";
import type { AppMcpServerOptions } from "@app/mcp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import { cliError, resolveApiBaseUrl, resolveApiToken } from "../config.js";

export const mcpCommand = Command.make(
  "mcp",
  {
    baseUrl: Flag.String("base-url").pipe(Flag.optional),
    token: Flag.String("token").pipe(Flag.optional),
  },
  Effect.fn(function* ({ baseUrl, token }) {
    const resolvedBaseUrl = yield* resolveApiBaseUrl(baseUrl);
    const resolvedToken = yield* resolveApiToken(token);
    const options: AppMcpServerOptions = Option.match(resolvedToken, {
      onNone: () => ({ baseUrl: resolvedBaseUrl }),
      onSome: (value) => ({ baseUrl: resolvedBaseUrl, token: value }),
    });
    yield* Effect.tryPromise({
      try: () => startAppMcpStdioServer(options),
      catch: cliError("Unable to start app MCP server"),
    });
  }),
).pipe(Command.withDescription("Run the App MCP server over stdio"));
