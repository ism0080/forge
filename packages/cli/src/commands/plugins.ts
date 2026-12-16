import { DEFAULT_CONFIG } from "@ism0080/forge-core";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as cliConfig from "../config.js";

const pluginsList = Command.make(
  "list",
  {},
  Effect.fn(function* () {
    const client = yield* cliConfig.makeClient(DEFAULT_CONFIG);
    const payload = yield* Effect.tryPromise({
      try: () => client.plugins.list(),
      catch: cliConfig.cliError("plugins failed"),
    });

    for (const plugin of payload.plugins) {
      const caps = plugin.capabilities.map((capability) => capability.id).join(", ");
      yield* Effect.log(`${plugin.id}: ${caps}`);
    }
  }),
).pipe(Command.withDescription("List plugin capabilities"));

export const pluginsCommand = Command.make("plugins").pipe(
  Command.withDescription("Plugin commands"),
  Command.withSubcommands([pluginsList]),
);
