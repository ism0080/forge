import { readFileSync } from "node:fs";
import { CliError, ForgeConfigFromJson, type ForgeConfig } from "@ism0080/forge-core";
import { createClient } from "@ism0080/forge-sdk";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const cliError =
  (message: string) =>
  (cause: unknown): CliError =>
    new CliError({ message, cause });

export const readForgeConfig = (cwd: string = process.cwd()) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs
      .readFileString(`${cwd}/forge.json`)
      .pipe(Effect.mapError(cliError("Unable to read forge.json")));
    return yield* Schema.decodeUnknownEffect(ForgeConfigFromJson)(raw).pipe(
      Effect.mapError(cliError("Invalid forge.json")),
    );
  });

export const readForgeConfigOptional = (cwd: string = process.cwd()) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs.exists(`${cwd}/forge.json`).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return Option.none<ForgeConfig>();
    }
    const config = yield* readForgeConfig(cwd);
    return Option.some(config);
  });

export const makeClient = (config: ForgeConfig) =>
  Effect.gen(function* () {
    const baseUrl = yield* Config.String("FORGE_API_BASE_URL").pipe(
      Config.withDefault(config.apiBaseUrl),
    );
    return yield* Effect.try({
      try: () => createClient({ baseUrl, siteId: config.siteId }),
      catch: cliError("Unable to create forge client"),
    });
  });

export const readCliVersion = (): string => {
  const { version } = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
  )(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  return version;
};
