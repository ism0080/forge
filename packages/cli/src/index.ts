#!/usr/bin/env node

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { readCliVersion } from "./config.js";
import { cloudCommand } from "./commands/cloud.js";
import { dbCommand } from "./commands/db.js";
import { deployCommand } from "./commands/deploy.js";
import { devCommand } from "./commands/dev.js";
import { initCommand } from "./commands/init.js";
import { jobsCommand } from "./commands/jobs.js";
import { mcpCommand } from "./commands/mcp.js";
import { pluginsCommand } from "./commands/plugins.js";

const CLI_VERSION = readCliVersion();

const cli = Command.make("forge").pipe(
  Command.withDescription("Forge CLI"),
  Command.withSubcommands([
    initCommand,
    deployCommand,
    dbCommand,
    jobsCommand,
    pluginsCommand,
    devCommand,
    cloudCommand,
    mcpCommand,
  ]),
);

Command.run(cli, { version: CLI_VERSION }).pipe(
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);
