import { cartridgeFromLayer, withCartridgeLifecycle } from "@app/runtime";
import { InMemoryCacheLayer } from "./in-memory.js";

export { CacheService, type CacheApi, InMemoryCacheLayer } from "./in-memory.js";
export { CacheInvalidationTapLayer, cacheInvalidationTapCartridge } from "./db-events-tap.js";

export const cacheCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("cache", InMemoryCacheLayer),
);
