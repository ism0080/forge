import { describe, expect, it } from "@effect/vitest";
import { Context, Deferred, Effect, Exit, Fiber, Layer, Ref, Scope } from "effect";
import * as TestClock from "effect/testing/TestClock";
import {
  cartridgeFromLayer,
  composeCartridges,
  dbEventsCartridge,
  dbEventsConsoleTapCartridge,
  optionalCartridge,
  parseDisabledCartridges,
  storageCartridge,
  withCartridgeLifecycle,
} from "../src/cartridges/index.js";
import { DbEventsService } from "../src/services/db/events.js";
import { StorageService } from "../src/services/storage/service.js";

class TestConfigService extends Context.Service<TestConfigService, { readonly value: string }>()(
  "test/TestConfigService",
) {}

class LifecycleService extends Context.Service<LifecycleService, { readonly id: string }>()(
  "test/LifecycleService",
) {}

describe("cartridges", () => {
  it.effect("disabling an optional Layer<never> cartridge yields a clean working layer", () =>
    Effect.gen(function* () {
      const built = yield* Ref.make(false);
      const base = cartridgeFromLayer(
        "core",
        Layer.succeed(TestConfigService, { value: "core-value" }),
      );
      const optional = cartridgeFromLayer(
        "optional",
        Layer.effectDiscard(
          Effect.gen(function* () {
            const config = yield* TestConfigService;
            expect(config.value).toBe("core-value");
            yield* Ref.set(built, true);
          }),
        ),
      );

      const disabledLayer = optionalCartridge(optional, new Set(["optional"])).pipe(
        Layer.provideMerge(base.layer),
      );
      const enabledLayer = optionalCartridge(optional, new Set()).pipe(
        Layer.provideMerge(base.layer),
      );

      const useCore = Effect.gen(function* () {
        const config = yield* TestConfigService;
        expect(config.value).toBe("core-value");
      });

      yield* useCore.pipe(Effect.provide(disabledLayer));
      expect(yield* Ref.get(built)).toBe(false);

      yield* useCore.pipe(Effect.provide(enabledLayer));
      expect(yield* Ref.get(built)).toBe(true);

      const disabledConsoleTap = optionalCartridge(
        dbEventsConsoleTapCartridge,
        new Set(["db-events-console-tap"]),
      ).pipe(Layer.provideMerge(dbEventsCartridge.layer));

      yield* Effect.gen(function* () {
        const events = yield* DbEventsService;
        expect(events.publish).toBeTypeOf("function");
      }).pipe(Effect.provide(disabledConsoleTap));

      expect(parseDisabledCartridges(" job-runner, db-events-console-tap ,, ")).toEqual([
        "job-runner",
        "db-events-console-tap",
      ]);
    }),
  );

  it.effect(
    "swapping the storage cartridge resolves StorageService to the test implementation",
    () =>
      Effect.gen(function* () {
        const marker = new TextEncoder().encode("from-memory-storage");
        const memoryStorageCartridge = cartridgeFromLayer(
          "storage",
          Layer.succeed(StorageService, {
            putObject: () => Effect.void,
            getObject: () => Effect.succeed(marker),
            listKeys: () => Effect.succeed([]),
            deletePrefix: () => Effect.void,
          }),
        );
        expect(memoryStorageCartridge.name).toBe(storageCartridge.name);

        const swappedLayer = composeCartridges(
          cartridgeFromLayer(
            "app-config",
            Layer.succeed(TestConfigService, { value: "swapped-storage" }),
          ),
          memoryStorageCartridge,
        ).layer;

        const bytes = yield* Effect.gen(function* () {
          const config = yield* TestConfigService;
          const storage = yield* StorageService;
          expect(config.value).toBe("swapped-storage");
          return yield* storage.getObject("sites", "sites/demo/index.html");
        }).pipe(Effect.provide(swappedLayer));

        expect(new TextDecoder().decode(bytes)).toBe("from-memory-storage");
      }),
  );

  it.effect("runs the cartridge finalizer when its scope closes", () =>
    Effect.gen(function* () {
      const released = yield* Ref.make(false);
      const cartridge = cartridgeFromLayer(
        "closing",
        Layer.effect(
          LifecycleService,
          Effect.acquireRelease(Effect.succeed({ id: "closing" }), () => Ref.set(released, true)),
        ),
      );
      const lifecycle = withCartridgeLifecycle(cartridge, "100 millis");

      const scope = yield* Scope.make("sequential");
      const context = yield* Layer.buildWithScope(lifecycle.layer, scope);
      expect(Context.get(context, LifecycleService).id).toBe("closing");
      expect(yield* Ref.get(released)).toBe(false);

      yield* Scope.close(scope, Exit.void);
      expect(yield* Ref.get(released)).toBe(true);
    }),
  );

  it.effect("runs the cartridge finalizer when acquisition is interrupted", () =>
    Effect.gen(function* () {
      const released = yield* Ref.make(false);
      const ready = yield* Deferred.make<void>();
      const cartridge = cartridgeFromLayer(
        "interrupted",
        Layer.effect(
          LifecycleService,
          Effect.acquireRelease(Effect.succeed({ id: "interrupted" }), () =>
            Ref.set(released, true),
          ),
        ),
      );
      const lifecycle = withCartridgeLifecycle(cartridge, "100 millis");

      const fiber = yield* Effect.forkChild(
        Effect.scoped(
          Effect.gen(function* () {
            const context = yield* Layer.build(lifecycle.layer);
            expect(Context.get(context, LifecycleService).id).toBe("interrupted");
            yield* Deferred.succeed(ready, undefined);
            return yield* Effect.never;
          }),
        ),
      );

      yield* Deferred.await(ready);
      yield* Fiber.interrupt(fiber);
      expect(yield* Ref.get(released)).toBe(true);
    }),
  );

  it.effect("bounds a hung finalizer with Effect.timeout during shutdown", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const cartridge = cartridgeFromLayer(
        "hung",
        Layer.effect(
          LifecycleService,
          Effect.acquireRelease(Effect.succeed({ id: "hung" }), () =>
            Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
          ),
        ),
      );
      const lifecycle = withCartridgeLifecycle(cartridge, "50 millis");

      const scope = yield* Scope.make("sequential");
      yield* Layer.buildWithScope(lifecycle.layer, scope);
      const closeFiber = yield* Effect.forkChild(Scope.close(scope, Exit.void));

      yield* Deferred.await(started);
      yield* TestClock.adjust("100 millis");

      const exit = yield* Fiber.await(closeFiber);
      expect(Exit.isSuccess(exit)).toBe(true);
    }),
  );
});
