/// <reference types="@cloudflare/workers-types" />

import {
  type CacheApi,
  CacheService,
  type Cartridge,
  cartridgeFromLayer,
  InMemoryCacheLayer,
} from "@app/runtime";
import { Duration, Effect, Layer, Option, Schema } from "effect";
import type { AppWorkerEnv } from "../env.js";

// Cloudflare KV rejects `expirationTtl` values below 60 seconds, so clamp
// shorter cache TTLs up to the platform minimum.
const MIN_KV_EXPIRATION_TTL_SECONDS = 60;

class KvCacheOperationError extends Schema.TaggedError<
  KvCacheOperationError,
  { readonly brand: unique symbol }
>()("KvCacheOperationError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

const toKvCacheError =
  (operation: string) =>
  (cause: unknown): KvCacheOperationError =>
    new KvCacheOperationError({ operation, cause });

const toExpirationTtl = (ttl: Duration.Input): number =>
  Math.max(MIN_KV_EXPIRATION_TTL_SECONDS, Math.ceil(Duration.toMillis(ttl) / 1000));

const logCacheFailure =
  (operation: string, key?: string) =>
  (cause: unknown): Effect.Effect<void> =>
    key === undefined
      ? Effect.logWarning("cache.kv.operation_failed", { operation, cause })
      : Effect.logWarning("cache.kv.operation_failed", { operation, key, cause });

export const makeKvCache = (kv: KVNamespace): CacheApi => {
  const get = Effect.fn("Cache.kv.get")((key: string): Effect.Effect<Option.Option<string>> =>
    Effect.tryPromise({
      try: () => kv.get(key),
      catch: toKvCacheError("get"),
    }).pipe(
      Effect.map((value) => Option.fromNullishOr(value)),
      Effect.catchCause((cause) =>
        logCacheFailure("get", key)(cause).pipe(Effect.as(Option.none<string>())),
      ),
    ),
  );

  const set = Effect.fn("Cache.kv.set")(
    (key: string, value: string, ttl: Duration.Input): Effect.Effect<void> =>
      Effect.tryPromise({
        try: () => kv.put(key, value, { expirationTtl: toExpirationTtl(ttl) }),
        catch: toKvCacheError("set"),
      }).pipe(Effect.catchCause(logCacheFailure("set", key))),
  );

  const deleteImpl = (key: string): Effect.Effect<void> =>
    Effect.tryPromise({
      try: () => kv.delete(key),
      catch: toKvCacheError("delete"),
    }).pipe(Effect.catchCause(logCacheFailure("delete", key)));

  const deleteKey = Effect.fn("Cache.kv.delete")((key: string): Effect.Effect<void> =>
    deleteImpl(key),
  );

  const clear: Effect.Effect<void> = Effect.gen(function* () {
    let cursor: string | undefined;
    for (;;) {
      const page = yield* Effect.tryPromise({
        try: () => kv.list(cursor === undefined ? {} : { cursor }),
        catch: toKvCacheError("list"),
      });
      for (const key of page.keys) {
        yield* deleteImpl(key.name);
      }
      if (page.list_complete) {
        return;
      }
      cursor = page.cursor;
    }
  }).pipe(Effect.catchCause(logCacheFailure("clear")));

  return {
    get,
    set,
    delete: deleteKey,
    clear,
  } satisfies CacheApi;
};

export const kvCacheLayer = (kv: KVNamespace): Layer.Layer<CacheService> =>
  Layer.sync(CacheService, () => makeKvCache(kv));

export const cacheCartridge = (env: AppWorkerEnv): Cartridge<CacheService> =>
  cartridgeFromLayer(
    "cache",
    env.CACHE === undefined ? InMemoryCacheLayer : kvCacheLayer(env.CACHE),
  );

export const makeKvCacheLayer = kvCacheLayer;
