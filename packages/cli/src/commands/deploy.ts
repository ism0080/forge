import { randomUUID } from "node:crypto";
import { DEFAULT_CONFIG, SiteId, type ForgeConfig } from "@ism0080/forge-core";
import { createClient } from "@ism0080/forge-sdk";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as cliConfig from "../config.js";
import { collectFiles, readMigrations } from "../files.js";

const cwd = process.cwd();

const SiteSpaConfigFromJson = Schema.fromJsonString(Schema.Struct({ spa: Schema.Boolean }));

const applyConfiguredMigrations = (
  config: ForgeConfig,
  client: Awaited<ReturnType<typeof createClient>>,
) =>
  Effect.gen(function* () {
    if (config.database === undefined) {
      return;
    }
    const path = yield* Path.Path;
    const directory = path.join(cwd, config.database.migrations);
    const migrations = yield* readMigrations(directory);
    const result = yield* Effect.tryPromise({
      try: () => client.db.applyMigrations(randomUUID(), migrations),
      catch: cliConfig.cliError("Database migration failed"),
    });
    for (const id of result.applied) {
      yield* Effect.log(`applied migration ${id}`);
    }
  });

export const deployCommand = Command.make(
  "deploy",
  {
    folder: Argument.String("folder").pipe(Argument.optional),
    siteId: Argument.String("site-id").pipe(Argument.optional),
  },
  Effect.fn(function* ({ folder, siteId }) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const folderArg = Option.getOrUndefined(folder);
    const siteIdArg = Option.getOrUndefined(siteId);
    const config: ForgeConfig =
      folderArg || siteIdArg
        ? {
            siteId: SiteId.make(siteIdArg ?? path.basename(folderArg ?? cwd)),
            entry: folderArg ?? ".",
            apiBaseUrl: DEFAULT_CONFIG.apiBaseUrl,
            spa: true,
          }
        : yield* cliConfig.readForgeConfig(cwd);
    const client = yield* cliConfig.makeClient(config);
    yield* applyConfiguredMigrations(config, client);
    const root = path.join(cwd, config.entry);
    const files = yield* collectFiles(root);

    for (const filePath of files) {
      const data = yield* fs
        .readFile(filePath)
        .pipe(Effect.mapError(cliConfig.cliError(`Unable to read file ${filePath}`)));
      const rel = path.relative(root, filePath).replaceAll("\\", "/");
      yield* Effect.tryPromise({
        try: () =>
          client.upload({ path: rel, contentBase64: Buffer.from(data).toString("base64") }),
        catch: cliConfig.cliError(`Upload failed for ${rel}`),
      });
      yield* Effect.log(`uploaded ${rel}`);
    }

    const siteConfig = yield* Schema.encodeEffect(SiteSpaConfigFromJson)({
      spa: config.spa ?? true,
    });
    yield* Effect.tryPromise({
      try: () =>
        client.upload({
          path: "forge.json",
          contentBase64: Buffer.from(siteConfig).toString("base64"),
        }),
      catch: cliConfig.cliError("Upload failed for forge.json"),
    });

    yield* Effect.log(`Deploy complete for site '${config.siteId}'`);
  }),
).pipe(Command.withDescription("Deploy local files to the forge API"));
