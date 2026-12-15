import { Effect } from "effect";

export const program = Effect.gen(function* () {
  yield* Effect.succeed(0);
  return Effect.runSync(Effect.succeed(1));
});
