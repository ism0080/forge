import { Clock, Duration, Effect, Layer, Option, Ref } from "effect";
import { type CacheApi, CacheService } from "./service.js";

export interface CacheEntry {
  readonly value: string;
  readonly expiresAt: number;
}

export type CacheStore = Map<string, CacheEntry>;

const readEntry = (
  entries: CacheStore,
  key: string,
  now: number,
): readonly [Option.Option<string>, CacheStore] => {
  const entry = entries.get(key);
  if (entry === undefined) {
    return [Option.none<string>(), entries];
  }
  if (entry.expiresAt > now) {
    return [Option.some(entry.value), entries];
  }

  const nextEntries = new Map(entries);
  nextEntries.delete(key);
  return [Option.none<string>(), nextEntries];
};

const removeEntry = (entries: CacheStore, key: string): CacheStore => {
  if (!entries.has(key)) {
    return entries;
  }
  const nextEntries = new Map(entries);
  nextEntries.delete(key);
  return nextEntries;
};

const pruneExpiredEntries = (entries: CacheStore, now: number): CacheStore => {
  const nextEntries = new Map<string, CacheEntry>();
  for (const [key, entry] of entries) {
    if (entry.expiresAt > now) {
      nextEntries.set(key, entry);
    }
  }
  return nextEntries;
};

export const makeInMemoryCache = (store: Ref.Ref<CacheStore>): CacheApi => {
  const get = Effect.fn("Cache.get")((key: string): Effect.Effect<Option.Option<string>> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* Ref.modify(store, (entries) => readEntry(entries, key, now));
    }),
  );

  const set = Effect.fn("Cache.set")(
    (key: string, value: string, ttl: Duration.Input): Effect.Effect<void> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const expiresAt = now + Duration.toMillis(ttl);
        yield* Ref.update(store, (entries) => {
          const nextEntries = pruneExpiredEntries(entries, now);
          nextEntries.set(key, { value, expiresAt });
          return nextEntries;
        });
      }),
  );

  const deleteKey = Effect.fn("Cache.delete")((key: string): Effect.Effect<void> =>
    Ref.update(store, (entries) => removeEntry(entries, key)),
  );

  const clear: Effect.Effect<void> = Ref.set(store, new Map<string, CacheEntry>());

  return {
    get,
    set,
    delete: deleteKey,
    clear,
  } satisfies CacheApi;
};

export const InMemoryCacheLayer: Layer.Layer<CacheService> = Layer.effect(
  CacheService,
  Effect.gen(function* () {
    const store = yield* Ref.make<CacheStore>(new Map());
    return makeInMemoryCache(store);
  }),
);
