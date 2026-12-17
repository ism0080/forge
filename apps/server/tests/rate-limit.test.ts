import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { CacheService, InMemoryCacheLayer, rateLimitCartridge } from "../src/cartridges/index.js";
import { CacheRateLimitLayer, RateLimitService } from "../src/cartridges/rate-limit/index.js";
import type { CacheApi } from "../src/cartridges/cache/index.js";

interface FakeCacheState {
  readonly store: Map<string, string>;
  readonly writes: Array<string>;
}

const makeFakeCache = (state: FakeCacheState): CacheApi => ({
  get: (key): Effect.Effect<Option.Option<string>> =>
    Effect.sync(() => {
      const raw = state.store.get(key);
      return raw === undefined ? Option.none<string>() : Option.some(raw);
    }),
  set: (key, value): Effect.Effect<void> =>
    Effect.sync(() => {
      state.store.set(key, value);
      state.writes.push(`${key}=${value}`);
    }),
  delete: (key): Effect.Effect<void> =>
    Effect.sync(() => {
      state.store.delete(key);
    }),
  clear: Effect.sync(() => {
    state.store.clear();
  }),
});

const provideFakeRateLimit = <A, E>(
  state: FakeCacheState,
  effect: Effect.Effect<A, E, RateLimitService>,
): Effect.Effect<A, E> =>
  effect.pipe(
    Effect.provide(
      CacheRateLimitLayer.pipe(Layer.provide(Layer.succeed(CacheService, makeFakeCache(state)))),
    ),
  );

const CounterSchema = Schema.Struct({
  count: Schema.Finite,
  windowIndex: Schema.Finite,
});
const decodeCounter = Schema.decodeUnknownSync(Schema.fromJsonString(CounterSchema));

describe("rate limit", () => {
  it.effect("allows requests under the limit and reports remaining", () => {
    const state: FakeCacheState = { store: new Map(), writes: [] };
    return provideFakeRateLimit(
      state,
      Effect.gen(function* () {
        const rateLimit = yield* RateLimitService;

        const first = yield* rateLimit.check("api", 3, "60 seconds");
        expect(first.allowed).toBe(true);
        expect(first.remaining).toBe(2);

        const second = yield* rateLimit.check("api", 3, "60 seconds");
        expect(second.allowed).toBe(true);
        expect(second.remaining).toBe(1);
        expect(state.writes).toHaveLength(2);
        expect(state.store.get("rate-limit:api")).toBeDefined();
      }),
    );
  });

  it.effect("denies at the limit without writing an extra counter increment", () => {
    const state: FakeCacheState = { store: new Map(), writes: [] };
    return provideFakeRateLimit(
      state,
      Effect.gen(function* () {
        const rateLimit = yield* RateLimitService;

        const first = yield* rateLimit.check("api", 2, "60 seconds");
        expect(first.allowed).toBe(true);
        const second = yield* rateLimit.check("api", 2, "60 seconds");
        expect(second.allowed).toBe(true);

        const denied = yield* rateLimit.check("api", 2, "60 seconds");
        expect(denied.allowed).toBe(false);
        expect(denied.remaining).toBe(0);
        expect(state.writes).toHaveLength(2);
        const stored = state.store.get("rate-limit:api");
        expect(stored).toBeDefined();
        if (stored !== undefined) {
          expect(decodeCounter(stored).count).toBe(2);
        }
      }),
    );
  });

  it.effect("reports a retry-after within the current window", () => {
    const state: FakeCacheState = { store: new Map(), writes: [] };
    return provideFakeRateLimit(
      state,
      Effect.gen(function* () {
        const rateLimit = yield* RateLimitService;
        const windowMillis = 60_000;

        const allowed = yield* rateLimit.check("api", 1, windowMillis);
        expect(allowed.allowed).toBe(true);

        yield* TestClock.adjust("15 seconds");

        const denied = yield* rateLimit.check("api", 1, windowMillis);
        expect(denied.allowed).toBe(false);
        expect(denied.remaining).toBe(0);
        expect(denied.retryAfterMillis).toBeGreaterThan(0);
        expect(denied.retryAfterMillis).toBeLessThanOrEqual(windowMillis);
      }),
    );
  });

  it.effect("reuses the same cache key across window boundaries", () => {
    const state: FakeCacheState = { store: new Map(), writes: [] };
    return provideFakeRateLimit(
      state,
      Effect.gen(function* () {
        const rateLimit = yield* RateLimitService;

        const first = yield* rateLimit.check("api", 1, 60_000);
        expect(first.allowed).toBe(true);

        yield* TestClock.adjust("61 seconds");

        const second = yield* rateLimit.check("api", 1, 60_000);
        expect(second.allowed).toBe(true);
        expect([...state.store.keys()]).toEqual(["rate-limit:api"]);
        const stored = state.store.get("rate-limit:api");
        expect(stored).toBeDefined();
        if (stored !== undefined) {
          expect(decodeCounter(stored).count).toBe(1);
        }
        expect(state.writes).toHaveLength(2);
      }),
    );
  });

  it.effect("handles non-positive windows safely without caching", () => {
    const state: FakeCacheState = { store: new Map(), writes: [] };
    return provideFakeRateLimit(
      state,
      Effect.gen(function* () {
        const rateLimit = yield* RateLimitService;

        const zero = yield* rateLimit.check("api", 5, 0);
        expect(zero.allowed).toBe(true);
        expect(zero.remaining).toBe(5);
        expect(zero.retryAfterMillis).toBe(0);
        expect(Number.isFinite(zero.retryAfterMillis)).toBe(true);

        const negative = yield* rateLimit.check("api", 5, -1000);
        expect(negative.allowed).toBe(true);
        expect(negative.remaining).toBe(5);
        expect(negative.retryAfterMillis).toBe(0);
        expect(Number.isFinite(negative.retryAfterMillis)).toBe(true);

        expect(state.writes).toHaveLength(0);
        expect(state.store.size).toBe(0);
      }),
    );
  });

  it.effect("decrements remaining and denies over the real in-memory cache", () => {
    const layer = CacheRateLimitLayer.pipe(Layer.provide(InMemoryCacheLayer));
    return Effect.gen(function* () {
      const rateLimit = yield* RateLimitService;

      const first = yield* rateLimit.check("api", 2, "60 seconds");
      expect(first.allowed).toBe(true);
      expect(first.remaining).toBe(1);

      const second = yield* rateLimit.check("api", 2, "60 seconds");
      expect(second.allowed).toBe(true);
      expect(second.remaining).toBe(0);

      const third = yield* rateLimit.check("api", 2, "60 seconds");
      expect(third.allowed).toBe(false);
      expect(third.remaining).toBe(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("exposes the rate-limit cartridge under its expected name", () =>
    Effect.sync(() => {
      expect(rateLimitCartridge.name).toBe("rate-limit");
    }),
  );
});
