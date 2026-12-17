import { readFileSync } from "node:fs";
import { CliError } from "@app/core";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const cliError =
  (message: string) =>
  (cause: unknown): CliError =>
    new CliError({ message, cause });

const DEFAULT_API_BASE_URL = "http://localhost:8787";

export const resolveApiBaseUrl = (flag: Option.Option<string>) =>
  Effect.gen(function* () {
    const fromFlag = Option.getOrUndefined(flag);
    if (fromFlag !== undefined && fromFlag.trim().length > 0) {
      return fromFlag.trim();
    }
    const fromEnv = yield* Config.String("API_BASE_URL").pipe(
      Config.withDefault(DEFAULT_API_BASE_URL),
    );
    return fromEnv.trim().length > 0 ? fromEnv.trim() : DEFAULT_API_BASE_URL;
  });

export const resolveApiToken = (flag: Option.Option<string>) =>
  Effect.gen(function* () {
    const fromFlag = Option.getOrUndefined(flag);
    if (fromFlag !== undefined && fromFlag.trim().length > 0) {
      return Option.some(fromFlag.trim());
    }
    const fromEnv = yield* Config.String("API_TOKEN").pipe(Config.withDefault(""));
    return fromEnv.trim().length > 0 ? Option.some(fromEnv.trim()) : Option.none<string>();
  });

export const readCliVersion = (): string => {
  const { version } = Schema.decodeSync(
    Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
  )(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  return version;
};
