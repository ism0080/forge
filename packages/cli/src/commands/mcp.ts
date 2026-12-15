import { CliError, ForgeConfigFromJson } from "@ism0080/forge-core";
import { startForgeMcpStdioServer } from "@ism0080/forge-mcp";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

const cwd = process.cwd();
const configPath = `${cwd}/forge.json`;

const cliError =
  (message: string) =>
  (cause: unknown): CliError =>
    new CliError({ message, cause });

const readConfig = () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs
      .readFileString(configPath)
      .pipe(Effect.mapError(cliError("Unable to read forge.json")));
    return yield* Schema.decodeUnknownEffect(ForgeConfigFromJson)(raw).pipe(
      Effect.mapError(cliError("Invalid forge.json")),
    );
  });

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
    const config = yield* readConfig();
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
