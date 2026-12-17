#!/usr/bin/env node

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { readCliVersion } from "./config.js";
import { cloudCommand } from "./commands/cloud.js";
import { mcpCommand } from "./commands/mcp.js";

const CLI_VERSION = readCliVersion();

const cli = Command.make("app").pipe(
  Command.withDescription("App CLI"),
  Command.withSubcommands([cloudCommand, mcpCommand]),
);

Command.run(cli, { version: CLI_VERSION }).pipe(
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);
