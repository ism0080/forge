import { Effect, Layer, Stream } from "effect";
import { DbEventsService, cartridgeFromLayer, withCartridgeLifecycle } from "@app/runtime";
import { CacheService } from "./in-memory.js";

export const CacheInvalidationTapLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const events = yield* DbEventsService;
    const cache = yield* CacheService;
    yield* events.stream().pipe(
      Stream.runForEach((event) => cache.invalidateSite(event.siteId)),
      Effect.forkScoped,
    );
  }),
);

export const cacheInvalidationTapCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("cache-invalidation-tap", CacheInvalidationTapLayer),
);
