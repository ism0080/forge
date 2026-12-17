import { APP_CONFIG } from "@app/core";
import * as Command from "effect/cli/Command";
import { buildProjectedApiCommands } from "./commands/api.js";
import { cloudCommand } from "./commands/cloud.js";
import { mcpCommand } from "./commands/mcp.js";

export const buildCliCommand = () =>
  Command.make(APP_CONFIG.slug).pipe(
    Command.withDescription(APP_CONFIG.description),
    Command.withSubcommands([...buildProjectedApiCommands(), cloudCommand, mcpCommand]),
  );
