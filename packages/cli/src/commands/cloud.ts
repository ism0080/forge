import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { CliError, ForgeConfigFromJson } from "@ism0080/forge-core";

const cwd = process.cwd();
const configPath = `${cwd}/forge.json`;
const DEFAULT_STACK = "./alchemy.run.ts";

const cliError =
  (message: string) =>
  (cause: unknown): CliError =>
    new CliError({ message, cause });

const stackFlag = Flag.String("stack").pipe(
  Flag.withAlias("config"),
  Flag.withDescription("Path to the Alchemy stack entrypoint"),
  Flag.optional,
);

const stageFlag = Flag.String("stage").pipe(
  Flag.withDescription("Alchemy stage to target"),
  Flag.optional,
);

const readCloudDefaults = () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs.exists(configPath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return { stack: undefined, stage: undefined };
    }
    const raw = yield* fs
      .readFileString(configPath)
      .pipe(Effect.mapError(cliError("Unable to read forge.json")));
    const config = yield* Schema.decodeUnknownEffect(ForgeConfigFromJson)(raw).pipe(
      Effect.mapError(cliError("Invalid forge.json")),
    );
    return {
      stack: config.cloud?.stack,
      stage: config.cloud?.stage,
    };
  });

const runAlchemy = (
  subcommand: "plan" | "deploy" | "destroy" | "dev",
  stack: string,
  stage: string | undefined,
) =>
  Effect.gen(function* () {
    const args = [subcommand, "--config", stack];
    if (stage !== undefined) {
      args.push("--stage", stage);
    }

    const output = yield* Effect.flatMap(ChildProcessSpawner, (spawner) =>
      spawner.string(
        ChildProcess.make("alchemy", args, {
          cwd,
          shell: true,
          stdout: "inherit",
          stderr: "inherit",
        }),
        { includeStderr: true },
      ),
    ).pipe(
      Effect.mapError(
        (cause) =>
          new CliError({
            message: `alchemy ${subcommand} failed`,
            cause,
          }),
      ),
    );

    if (output.length > 0) {
      yield* Effect.log(output);
    }
  });

const makeCloudCommand = (subcommand: "plan" | "deploy" | "destroy" | "dev", description: string) =>
  Command.make(
    subcommand,
    {
      stack: stackFlag,
      stage: stageFlag,
    },
    Effect.fn(function* ({ stack, stage }) {
      const defaults = yield* readCloudDefaults();
      const resolvedStack = Option.getOrUndefined(stack) ?? defaults.stack ?? DEFAULT_STACK;
      const resolvedStage = Option.getOrUndefined(stage) ?? defaults.stage;
      yield* runAlchemy(subcommand, resolvedStack, resolvedStage);
    }),
  ).pipe(Command.withDescription(description));

const cloudPlan = makeCloudCommand("plan", "Preview changes to the Cloudflare stack");
const cloudDeploy = makeCloudCommand("deploy", "Deploy the stack to Cloudflare");
const cloudDestroy = makeCloudCommand("destroy", "Destroy the deployed Cloudflare stack");
const cloudDev = makeCloudCommand("dev", "Run the Cloudflare stack in local dev mode");

export const cloudCommand = Command.make("cloud").pipe(
  Command.withDescription("Cloudflare cloud deployment commands"),
  Command.withSubcommands([cloudPlan, cloudDeploy, cloudDestroy, cloudDev]),
);
