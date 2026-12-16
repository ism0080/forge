import { Clock, Context, Duration, Effect, Layer, Option, Ref } from "effect";

export interface CacheEntry {
  readonly value: string;
  readonly expiresAt: number;
}

type SiteCache = Map<string, CacheEntry>;
type CacheStore = Map<string, SiteCache>;

export interface CacheApi {
  readonly get: (siteId: string, key: string) => Effect.Effect<Option.Option<string>>;
  readonly set: (
    siteId: string,
    key: string,
    value: string,
    ttl: Duration.Input,
  ) => Effect.Effect<void>;
  readonly delete: (siteId: string, key: string) => Effect.Effect<void>;
  readonly invalidateSite: (siteId: string) => Effect.Effect<void>;
}

export class CacheService extends Context.Service<CacheService, CacheApi>()("forge/CacheService") {}

const readEntry = (
  sites: CacheStore,
  siteId: string,
  key: string,
  now: number,
): readonly [Option.Option<string>, CacheStore] => {
  const site = sites.get(siteId);
  if (site === undefined) {
    return [Option.none<string>(), sites];
  }
  const entry = site.get(key);
  if (entry === undefined) {
    return [Option.none<string>(), sites];
  }
  if (entry.expiresAt > now) {
    return [Option.some(entry.value), sites];
  }

  const nextSite = new Map(site);
  nextSite.delete(key);
  const nextSites = new Map(sites);
  if (nextSite.size === 0) {
    nextSites.delete(siteId);
  } else {
    nextSites.set(siteId, nextSite);
  }
  return [Option.none<string>(), nextSites];
};

const removeEntry = (sites: CacheStore, siteId: string, key: string): CacheStore => {
  const site = sites.get(siteId);
  if (site === undefined || !site.has(key)) {
    return sites;
  }
  const nextSite = new Map(site);
  nextSite.delete(key);
  const nextSites = new Map(sites);
  if (nextSite.size === 0) {
    nextSites.delete(siteId);
  } else {
    nextSites.set(siteId, nextSite);
  }
  return nextSites;
};

const make = Effect.gen(function* () {
  const store = yield* Ref.make<CacheStore>(new Map());

  const get = Effect.fn("Cache.get")(
    (siteId: string, key: string): Effect.Effect<Option.Option<string>> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        return yield* Ref.modify(store, (sites) => readEntry(sites, siteId, key, now));
      }),
  );

  const set = Effect.fn("Cache.set")(
    (siteId: string, key: string, value: string, ttl: Duration.Input): Effect.Effect<void> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const expiresAt = now + Duration.toMillis(ttl);
        yield* Ref.update(store, (sites) => {
          const nextSites = new Map(sites);
          const nextSite = new Map(sites.get(siteId));
          nextSite.set(key, { value, expiresAt });
          nextSites.set(siteId, nextSite);
          return nextSites;
        });
      }),
  );

  const deleteKey = Effect.fn("Cache.delete")((siteId: string, key: string): Effect.Effect<void> =>
    Ref.update(store, (sites) => removeEntry(sites, siteId, key)),
  );

  const invalidateSite = Effect.fn("Cache.invalidateSite")((siteId: string): Effect.Effect<void> =>
    Ref.update(store, (sites) => {
      if (!sites.has(siteId)) {
        return sites;
      }
      const nextSites = new Map(sites);
      nextSites.delete(siteId);
      return nextSites;
    }),
  );

  return {
    get,
    set,
    delete: deleteKey,
    invalidateSite,
  } satisfies CacheApi;
});

export const InMemoryCacheLayer = Layer.effect(CacheService, make);
