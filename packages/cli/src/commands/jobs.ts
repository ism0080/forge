import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as cliConfig from "../config.js";

const cwd = process.cwd();

const jobsList = Command.make(
  "list",
  {},
  Effect.fn(function* () {
    const config = yield* cliConfig.readForgeConfig(cwd);
    const client = yield* cliConfig.makeClient(config);
    const jobs = yield* Effect.tryPromise({
      try: () => client.jobs.list(),
      catch: cliConfig.cliError("Unable to list jobs"),
    });
    for (const job of jobs) {
      const state = job.enabled ? "enabled" : "disabled";
      yield* Effect.log(`${job.name} [${state}] ${job.schedule} next=${job.nextRunAt}`);
    }
    if (jobs.length === 0) {
      yield* Effect.log(`No jobs for site '${config.siteId}'`);
    }
  }),
).pipe(Command.withDescription("List scheduled jobs for the configured site"));

const jobsRun = Command.make(
  "run",
  { id: Argument.String("id") },
  Effect.fn(function* ({ id }) {
    const config = yield* cliConfig.readForgeConfig(cwd);
    const client = yield* cliConfig.makeClient(config);
    const job = yield* Effect.tryPromise({
      try: () => client.jobs.run(id),
      catch: cliConfig.cliError(`Unable to run job ${id}`),
    });
    yield* Effect.log(`Ran job '${job.name}' (${job.lastStatus ?? "unknown"})`);
  }),
).pipe(Command.withDescription("Run a scheduled job immediately"));

export const jobsCommand = Command.make("jobs").pipe(
  Command.withDescription("Scheduled job commands"),
  Command.withSubcommands([jobsList, jobsRun]),
);
