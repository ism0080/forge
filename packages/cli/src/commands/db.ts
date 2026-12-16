import { randomUUID } from "node:crypto";
import { CliError } from "@ism0080/forge-core";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as cliConfig from "../config.js";
import { readMigrations } from "../files.js";

const cwd = process.cwd();

const dbPush = Command.make(
  "push",
  {
    directory: Argument.String("directory").pipe(Argument.optional),
  },
  Effect.fn(function* ({ directory }) {
    const path = yield* Path.Path;
    const config = yield* cliConfig.readForgeConfig(cwd);
    const configuredDirectory = Option.getOrUndefined(directory) ?? config.database?.migrations;
    if (configuredDirectory === undefined) {
      return yield* new CliError({
        message: "Migration directory required; pass it or set database.migrations in forge.json",
      });
    }
    const migrations = yield* readMigrations(path.join(cwd, configuredDirectory));
    const client = yield* cliConfig.makeClient(config);
    const result = yield* Effect.tryPromise({
      try: () => client.db.applyMigrations(randomUUID(), migrations),
      catch: cliConfig.cliError("Database migration failed"),
    });
    yield* Effect.log(
      result.applied.length === 0
        ? `Database is up to date for site '${config.siteId}'`
        : `Applied ${result.applied.length} migration(s) for site '${config.siteId}'`,
    );
  }),
).pipe(Command.withDescription("Apply Drizzle SQL migrations to the site database"));

export const dbCommand = Command.make("db").pipe(
  Command.withDescription("Database commands"),
  Command.withSubcommands([dbPush]),
);
