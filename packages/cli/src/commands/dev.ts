import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { cliError } from "../config.js";

const cwd = process.cwd();

export const devCommand = Command.make(
  "dev",
  {},
  Effect.fn(function* () {
    const output = yield* Effect.flatMap(ChildProcessSpawner, (spawner) =>
      spawner.string(
        ChildProcess.make("docker", ["compose", "up", "--build"], {
          cwd,
          shell: true,
          stdout: "inherit",
          stderr: "inherit",
        }),
        { includeStderr: true },
      ),
    ).pipe(Effect.mapError(cliError("docker compose failed")));
    if (output.length > 0) {
      yield* Effect.log(output);
    }
  }),
).pipe(Command.withDescription("Run local development stack"));
