import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Ref } from "effect";
import * as TestClock from "effect/testing/TestClock";
import {
  CacheService,
  InMemoryCacheLayer,
  makeInMemoryCache,
  type CacheEntry,
} from "../src/cartridges/cache/index.js";

const provideCache = <A, E>(effect: Effect.Effect<A, E, CacheService>): Effect.Effect<A, E> =>
  effect.pipe(Effect.provide(InMemoryCacheLayer));

describe("cache", () => {
  it.effect("set then get returns the stored value", () =>
    provideCache(
      Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("greeting", "hello", "60 seconds");
        const result = yield* cache.get("greeting");
        expect(Option.isSome(result)).toBe(true);
        expect(Option.getOrNull(result)).toBe("hello");
      }),
    ),
  );

  it.effect("expires entries after their TTL", () =>
    provideCache(
      Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("ephemeral", "value", "60 seconds");

        const before = yield* cache.get("ephemeral");
        expect(Option.getOrNull(before)).toBe("value");

        yield* TestClock.adjust("61 seconds");

        const after = yield* cache.get("ephemeral");
        expect(Option.isNone(after)).toBe(true);
      }),
    ),
  );

  it.effect("delete removes a single key and clear empties the cache", () =>
    provideCache(
      Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("first", "1", "60 seconds");
        yield* cache.set("second", "2", "60 seconds");

        yield* cache.delete("first");
        expect(Option.isNone(yield* cache.get("first"))).toBe(true);
        expect(Option.getOrNull(yield* cache.get("second"))).toBe("2");

        yield* cache.clear;
        expect(Option.isNone(yield* cache.get("second"))).toBe(true);
      }),
    ),
  );

  it.effect("prunes expired entries on set so stale keys do not accumulate", () =>
    Effect.gen(function* () {
      const store = yield* Ref.make<Map<string, CacheEntry>>(new Map());
      const cache = makeInMemoryCache(store);

      yield* cache.set("short-lived", "1", "2 seconds");
      yield* cache.set("lasting", "2", "60 seconds");
      yield* TestClock.adjust("5 seconds");
      yield* cache.set("fresh", "3", "60 seconds");

      const entries = yield* Ref.get(store);
      expect([...entries.keys()].sort()).toEqual(["fresh", "lasting"]);
      expect(entries.size).toBe(2);
      expect(entries.has("short-lived")).toBe(false);
    }),
  );
});
