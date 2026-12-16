import { startForgeMcpStdioServer } from "@ism0080/forge-mcp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import { cliError, readForgeConfig } from "../config.js";

const cwd = process.cwd();

const resolveServerOptions = (flags: {
  readonly baseUrl: Option.Option<string>;
  readonly siteId: Option.Option<string>;
}) =>
  Effect.gen(function* () {
    const baseUrlFlag = Option.getOrUndefined(flags.baseUrl);
    const siteIdFlag = Option.getOrUndefined(flags.siteId);
    if (baseUrlFlag !== undefined && siteIdFlag !== undefined) {
      return { baseUrl: baseUrlFlag, siteId: siteIdFlag };
    }
    const config = yield* readForgeConfig(cwd);
    return {
      baseUrl: baseUrlFlag ?? config.apiBaseUrl,
      siteId: siteIdFlag ?? config.siteId,
    };
  });

export const mcpCommand = Command.make(
  "mcp",
  {
    baseUrl: Flag.String("base-url").pipe(Flag.optional),
    siteId: Flag.String("site-id").pipe(Flag.optional),
  },
  Effect.fn(function* ({ baseUrl, siteId }) {
    const options = yield* resolveServerOptions({ baseUrl, siteId });
    yield* Effect.tryPromise({
      try: () => startForgeMcpStdioServer(options),
      catch: cliError("Unable to start Forge MCP server"),
    });
  }),
).pipe(Command.withDescription("Run the Forge MCP server over stdio"));
