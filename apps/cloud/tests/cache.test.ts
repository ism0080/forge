/// <reference types="@cloudflare/workers-types" />

import { describe, expect, it } from "@effect/vitest";
import { Duration, Effect, Option } from "effect";
import { CacheService } from "@app/runtime";
import { makeKvCache, makeKvCacheLayer } from "../src/cartridges/cache.js";

type KvOperation = "get" | "put" | "delete" | "list";

interface FakeKvPut {
  readonly key: string;
  readonly value: string;
  readonly expirationTtl: number | undefined;
}

interface FakeKvState {
  readonly store: Map<string, string>;
  readonly puts: Array<FakeKvPut>;
  readonly deletes: Array<string>;
  readonly listCalls: Array<KVNamespaceListOptions>;
  readonly pageSize: number;
  readonly failOperations: Set<KvOperation>;
  readonly failingDeleteKeys: Set<string>;
}

interface FakeKvOptions {
  readonly pageSize?: number;
  readonly failOperations?: ReadonlyArray<KvOperation>;
  readonly failingDeleteKeys?: ReadonlyArray<string>;
}

const makeState = (options: FakeKvOptions = {}): FakeKvState => ({
  store: new Map(),
  puts: [],
  deletes: [],
  listCalls: [],
  pageSize: options.pageSize ?? 1000,
  failOperations: new Set(options.failOperations ?? []),
  failingDeleteKeys: new Set(options.failingDeleteKeys ?? []),
});

const makeKv = (state: FakeKvState): KVNamespace => {
  let listSnapshot: Array<string> | undefined;
  // SAFETY: this credential-free test double implements the KVNamespace methods used by the cache adapter.
  const kv = Object.assign({} as KVNamespace, {
    get: async (key: string): Promise<string | null> => {
      if (state.failOperations.has("get")) {
        throw new Error("kv get failed");
      }
      return state.store.get(key) ?? null;
    },
    put: async (key: string, value: string, options?: KVNamespacePutOptions): Promise<void> => {
      if (state.failOperations.has("put")) {
        throw new Error("kv put failed");
      }
      state.puts.push({ key, value, expirationTtl: options?.expirationTtl });
      state.store.set(key, value);
    },
    delete: async (key: string | Array<string>): Promise<void> => {
      if (state.failOperations.has("delete")) {
        throw new Error("kv delete failed");
      }
      const keys = Array.isArray(key) ? key : [key];
      for (const item of keys) {
        if (state.failingDeleteKeys.has(item)) {
          throw new Error(`kv delete failed for ${item}`);
        }
        state.deletes.push(item);
        state.store.delete(item);
      }
    },
    list: async (
      options?: KVNamespaceListOptions,
    ): Promise<KVNamespaceListResult<unknown, string>> => {
      if (state.failOperations.has("list")) {
        throw new Error("kv list failed");
      }
      state.listCalls.push(options ?? {});
      if (options?.cursor === undefined || options.cursor === null) {
        listSnapshot = [...state.store.keys()].sort();
      }
      const allKeys = listSnapshot ?? [...state.store.keys()].sort();
      const start =
        options?.cursor === undefined || options.cursor === null ? 0 : Number(options.cursor);
      const page = allKeys.slice(start, start + state.pageSize);
      const next = start + page.length;
      if (next < allKeys.length) {
        return {
          list_complete: false,
          keys: page.map((name) => ({ name })),
          cursor: String(next),
          cacheStatus: null,
        };
      }
      listSnapshot = undefined;
      return {
        list_complete: true,
        keys: page.map((name) => ({ name })),
        cacheStatus: null,
      };
    },
  });
  return kv;
};

describe("KV cache cartridge", () => {
  it.effect("get, set, and delete round-trip through KV", () =>
    Effect.gen(function* () {
      const state = makeState();
      const cache = makeKvCache(makeKv(state));

      yield* cache.set("greeting", "hello", Duration.seconds(90));
      expect(state.puts).toEqual([{ key: "greeting", value: "hello", expirationTtl: 90 }]);

      const loaded = yield* cache.get("greeting");
      expect(Option.getOrNull(loaded)).toBe("hello");

      const missing = yield* cache.get("missing");
      expect(Option.isNone(missing)).toBe(true);

      yield* cache.delete("greeting");
      expect(state.deletes).toEqual(["greeting"]);
      expect(Option.isNone(yield* cache.get("greeting"))).toBe(true);
    }),
  );

  it.effect("clamps expirationTtl to the Cloudflare KV 60-second minimum", () =>
    Effect.gen(function* () {
      const state = makeState();
      const cache = makeKvCache(makeKv(state));

      yield* cache.set("short", "value", Duration.seconds(5));
      yield* cache.set("fractional", "value", Duration.millis(60_500));
      yield* cache.set("long", "value", Duration.seconds(120));

      expect(state.puts).toEqual([
        { key: "short", value: "value", expirationTtl: 60 },
        { key: "fractional", value: "value", expirationTtl: 61 },
        { key: "long", value: "value", expirationTtl: 120 },
      ]);
    }),
  );

  it.effect("clear follows list cursors until every key is deleted", () =>
    Effect.gen(function* () {
      const state = makeState({ pageSize: 2 });
      for (const key of ["delta", "alpha", "charlie", "bravo", "echo"]) {
        state.store.set(key, "value");
      }
      const cache = makeKvCache(makeKv(state));

      yield* cache.clear;

      expect(state.listCalls).toEqual([{}, { cursor: "2" }, { cursor: "4" }]);
      expect(state.deletes).toEqual(["alpha", "bravo", "charlie", "delta", "echo"]);
      expect(state.store.size).toBe(0);
    }),
  );

  it.effect("clear continues deleting remaining keys when one deletion fails", () =>
    Effect.gen(function* () {
      const state = makeState({ pageSize: 2, failingDeleteKeys: ["bravo"] });
      for (const key of ["alpha", "bravo", "charlie", "delta", "echo"]) {
        state.store.set(key, "value");
      }
      const cache = makeKvCache(makeKv(state));

      yield* cache.clear;

      expect(state.listCalls).toEqual([{}, { cursor: "2" }, { cursor: "4" }]);
      expect(state.deletes).toEqual(["alpha", "charlie", "delta", "echo"]);
      expect([...state.store.keys()]).toEqual(["bravo"]);
    }),
  );

  it.effect("degrades gracefully when KV operations fail", () =>
    Effect.gen(function* () {
      const state = makeState({
        failOperations: ["get", "put", "delete", "list"],
      });
      const cache = makeKvCache(makeKv(state));

      const result = yield* cache.get("key");
      expect(Option.isNone(result)).toBe(true);
      yield* cache.set("key", "value", Duration.seconds(60));
      yield* cache.delete("key");
      yield* cache.clear;
    }),
  );

  it.effect("makeKvCacheLayer provides CacheService backed by KV", () =>
    Effect.gen(function* () {
      const state = makeState();
      const layer = makeKvCacheLayer(makeKv(state));

      yield* Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("layer-key", "layer-value", Duration.seconds(60));
        const loaded = yield* cache.get("layer-key");
        expect(Option.getOrNull(loaded)).toBe("layer-value");
      }).pipe(Effect.provide(layer));

      expect(state.store.get("layer-key")).toBe("layer-value");
    }),
  );
});
