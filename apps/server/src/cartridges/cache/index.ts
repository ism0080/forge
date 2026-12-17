import { cartridgeFromLayer, InMemoryCacheLayer, withCartridgeLifecycle } from "@app/runtime";

export { CacheService, type CacheApi, InMemoryCacheLayer, makeInMemoryCache } from "@app/runtime";
export type { CacheEntry, CacheStore } from "@app/runtime";

export const cacheCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("cache", InMemoryCacheLayer),
);
