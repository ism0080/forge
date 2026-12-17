#!/usr/bin/env node

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { buildCliCommand } from "./cli.js";
import { readCliVersion } from "./config.js";

const CLI_VERSION = readCliVersion();

const cli = buildCliCommand();

Command.run(cli, { version: CLI_VERSION }).pipe(
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);
