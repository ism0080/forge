import { Duration, Effect, Exit, Fiber, Layer, Scope } from "effect";

export interface Cartridge<ROut, E = never, RIn = never> {
  readonly name: string;
  readonly layer: Layer.Layer<ROut, E, RIn>;
}

export const DEFAULT_CARTRIDGE_SHUTDOWN_TIMEOUT = "5 seconds";

export const parseDisabledCartridges = (value: string | undefined): ReadonlyArray<string> => {
  if (value === undefined) {
    return [];
  }
  const names: Array<string> = [];
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0) {
      names.push(trimmed);
    }
  }
  return names;
};

export const cartridgeFromLayer = <const Name extends string, ROut, E, RIn>(
  name: Name,
  layer: Layer.Layer<ROut, E, RIn>,
): Cartridge<ROut, E, RIn> => ({
  name,
  layer,
});

export const composeCartridges = <ROut1, E1, RIn1, ROut2, E2, RIn2>(
  first: Cartridge<ROut1, E1, RIn1>,
  second: Cartridge<ROut2, E2, RIn2>,
): Cartridge<ROut1 | ROut2, E1 | E2, RIn1 | RIn2> => ({
  name: `${first.name}+${second.name}`,
  layer: Layer.merge(first.layer, second.layer),
});

export const optionalCartridge = <E, RIn>(
  cartridge: Cartridge<never, E, RIn>,
  disabled: ReadonlySet<string>,
): Layer.Layer<never, E, RIn> => (disabled.has(cartridge.name) ? Layer.empty : cartridge.layer);

const closeScopeBounded = (
  cartridgeName: string,
  scope: Scope.Closeable,
  shutdownTimeout: Duration.Input,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const closeFiber = yield* Effect.forkDetach(Scope.close(scope, Exit.void));
    yield* Fiber.join(closeFiber).pipe(
      Effect.timeout(shutdownTimeout),
      Effect.catchCause((cause) =>
        Effect.logError(`cartridge "${cartridgeName}" shutdown failed or timed out`, cause),
      ),
    );
  });

export const withCartridgeLifecycle = <ROut, E, RIn>(
  cartridge: Cartridge<ROut, E, RIn>,
  shutdownTimeout: Duration.Input = DEFAULT_CARTRIDGE_SHUTDOWN_TIMEOUT,
): Cartridge<ROut, E, RIn> => {
  const layer = Layer.effectContext(
    Effect.gen(function* () {
      const acquired = yield* Effect.acquireRelease(
        Effect.gen(function* () {
          const scope = yield* Scope.make("sequential");
          const context = yield* Layer.buildWithScope(cartridge.layer, scope);
          return { scope, context };
        }),
        ({ scope }) => closeScopeBounded(cartridge.name, scope, shutdownTimeout),
      );
      return acquired.context;
    }),
  );

  return {
    name: cartridge.name,
    layer,
  };
};
