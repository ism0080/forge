import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { CollectionId, DocumentId, SiteId } from "@ism0080/forge-core";
import { DbEventsService, dbEventsCartridge } from "@ism0080/forge-runtime";
import {
  CacheService,
  InMemoryCacheLayer,
  cacheCartridge,
  cacheInvalidationTapCartridge,
} from "../src/cartridges/cache/index.js";

const provideCache = <A, E>(effect: Effect.Effect<A, E, CacheService>): Effect.Effect<A, E> =>
  effect.pipe(Effect.provide(InMemoryCacheLayer));

describe("cache", () => {
  it.effect("set then get returns the stored value", () =>
    provideCache(
      Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("site-a", "greeting", "hello", "60 seconds");
        const result = yield* cache.get("site-a", "greeting");
        expect(Option.isSome(result)).toBe(true);
        expect(Option.getOrNull(result)).toBe("hello");
      }),
    ),
  );

  it.effect("expires entries after their TTL", () =>
    provideCache(
      Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("site-a", "ephemeral", "value", "60 seconds");

        const before = yield* cache.get("site-a", "ephemeral");
        expect(Option.getOrNull(before)).toBe("value");

        yield* TestClock.adjust("61 seconds");

        const after = yield* cache.get("site-a", "ephemeral");
        expect(Option.isNone(after)).toBe(true);
      }),
    ),
  );

  it.effect("delete removes a single key and invalidateSite clears only that site", () =>
    provideCache(
      Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("site-a", "first", "1", "60 seconds");
        yield* cache.set("site-a", "second", "2", "60 seconds");
        yield* cache.set("site-b", "first", "b", "60 seconds");

        yield* cache.delete("site-a", "first");
        expect(Option.isNone(yield* cache.get("site-a", "first"))).toBe(true);
        expect(Option.getOrNull(yield* cache.get("site-a", "second"))).toBe("2");

        yield* cache.invalidateSite("site-a");
        expect(Option.isNone(yield* cache.get("site-a", "second"))).toBe(true);
        expect(Option.getOrNull(yield* cache.get("site-b", "first"))).toBe("b");
      }),
    ),
  );

  it.effect("invalidates a site's cache when a db event is published", () => {
    const base = Layer.merge(dbEventsCartridge.layer, cacheCartridge.layer);
    const layer = Layer.provideMerge(cacheInvalidationTapCartridge.layer, base);

    return Effect.gen(function* () {
      const cache = yield* CacheService;
      const events = yield* DbEventsService;

      yield* cache.set("site-a", "doc:1", "cached", "60 seconds");
      yield* cache.set("site-b", "doc:1", "other", "60 seconds");

      yield* Effect.yieldNow;

      yield* events.publish({
        type: "created",
        siteId: SiteId.make("site-a"),
        collection: CollectionId.make("posts"),
        id: DocumentId.make("doc-1"),
        at: "2026-01-01T00:00:00.000Z",
      });

      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;

      expect(Option.isNone(yield* cache.get("site-a", "doc:1"))).toBe(true);
      expect(Option.getOrNull(yield* cache.get("site-b", "doc:1"))).toBe("other");
    }).pipe(Effect.provide(layer));
  });
});
