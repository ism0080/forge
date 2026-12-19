/// <reference types="@cloudflare/workers-types" />

import { describe, expect, it } from "@effect/vitest";
import { Context, Duration, Effect, Layer, Option } from "effect";
import {
  CacheService,
  NotesRepository,
  QueueService,
  StorageService,
  type QueueMessage,
} from "@app/runtime";
import { cacheCartridge } from "../src/cartridges/cache.js";
import { notesCartridge } from "../src/cartridges/notes.js";
import { queueCartridge } from "../src/cartridges/queue.js";
import { storageCartridge } from "../src/cartridges/storage.js";
import type { AppWorkerEnv } from "../src/env.js";

const makeAssetsFetcher = (): Fetcher => ({
  fetch: async () => new Response(null, { status: 404 }),
  connect: () => {
    throw new Error("connect() is not used in cartridge tests");
  },
});

const makeKv = (): KVNamespace => {
  const store = new Map<string, string>();
  // SAFETY: this credential-free test double implements the KV methods used by the cache adapter.
  return Object.assign({} as KVNamespace, {
    get: async (key: string): Promise<string | null> => store.get(key) ?? null,
    put: async (key: string, value: string): Promise<void> => {
      store.set(key, value);
    },
    delete: async (key: string | Array<string>): Promise<void> => {
      const keys = Array.isArray(key) ? key : [key];
      for (const item of keys) {
        store.delete(item);
      }
    },
    list: async (): Promise<KVNamespaceListResult<unknown, string>> => ({
      list_complete: true,
      keys: [],
      cacheStatus: null,
    }),
  });
};

const emptyMetrics = () => ({
  backlogCount: 0,
  backlogBytes: 0,
  oldestMessageTimestamp: new Date(0),
});

const makeQueue = (): Queue<QueueMessage> => ({
  metrics: async () => emptyMetrics(),
  send: async () => ({ metadata: { metrics: emptyMetrics() } }),
  sendBatch: async () => ({ metadata: { metrics: emptyMetrics() } }),
});

const makeEnv = (overrides: Partial<Pick<AppWorkerEnv, "CACHE" | "QUEUE">> = {}): AppWorkerEnv => {
  // SAFETY: cartridge tests resolve the D1 notes repository without issuing queries.
  const db = {} as D1Database;
  // SAFETY: cartridge tests resolve the R2 storage adapter without issuing requests.
  const storage = {} as R2Bucket;
  return {
    ASSETS: makeAssetsFetcher(),
    DB: db,
    STORAGE: storage,
    ...overrides,
  };
};

describe("Cloudflare cartridges", () => {
  it.effect("exposes stable names matching the Node cartridge names", () =>
    Effect.sync(() => {
      const env = makeEnv();
      expect(cacheCartridge(env).name).toBe("cache");
      expect(queueCartridge(env).name).toBe("queue");
      expect(notesCartridge(env).name).toBe("notes");
      expect(storageCartridge(env).name).toBe("storage");
    }),
  );

  it.effect("degrades to in-memory cache and no-op queue without CACHE/QUEUE bindings", () =>
    Effect.gen(function* () {
      const env = makeEnv();

      yield* Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("greeting", "hello", Duration.seconds(60));
        const loaded = yield* cache.get("greeting");
        expect(Option.getOrNull(loaded)).toBe("hello");
      }).pipe(Effect.provide(cacheCartridge(env).layer));

      yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        yield* queue.enqueue("notes.created", { id: "note-1" });
      }).pipe(Effect.provide(queueCartridge(env).layer));
    }),
  );

  it.effect("uses Cloudflare bindings when CACHE/QUEUE are present", () =>
    Effect.gen(function* () {
      const env = makeEnv({ CACHE: makeKv(), QUEUE: makeQueue() });

      yield* Effect.gen(function* () {
        const cache = yield* CacheService;
        yield* cache.set("bound", "value", Duration.seconds(60));
        const loaded = yield* cache.get("bound");
        expect(Option.getOrNull(loaded)).toBe("value");
      }).pipe(Effect.provide(cacheCartridge(env).layer));

      yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        yield* queue.enqueue("notes.created", { id: "note-1" });
      }).pipe(Effect.provide(queueCartridge(env).layer));
    }),
  );

  it.effect("builds notes and storage cartridge layers from DB and STORAGE bindings", () =>
    Effect.gen(function* () {
      const env = makeEnv();

      const notesContext = yield* Effect.scoped(Layer.build(notesCartridge(env).layer));
      expect(Context.get(notesContext, NotesRepository)).toBeDefined();

      const storageContext = yield* Effect.scoped(Layer.build(storageCartridge(env).layer));
      expect(Context.get(storageContext, StorageService)).toBeDefined();
    }),
  );
});
