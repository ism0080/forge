import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { cliError, readForgeConfigOptional } from "../config.js";

const cwd = process.cwd();
const DEFAULT_STACK = "./alchemy.run.ts";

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
    const configOption = yield* readForgeConfigOptional(cwd);
    return Option.match(configOption, {
      onNone: () => ({ stack: undefined, stage: undefined }),
      onSome: (config) => ({
        stack: config.cloud?.stack,
        stage: config.cloud?.stage,
      }),
    });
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
    ).pipe(Effect.mapError(cliError(`alchemy ${subcommand} failed`)));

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
