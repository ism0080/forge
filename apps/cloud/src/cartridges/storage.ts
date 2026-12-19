import { StorageError, StorageNotFoundError } from "@app/core";
import {
  type Cartridge,
  cartridgeFromLayer,
  cleanStorageKey,
  normalizeStoragePrefix,
  type StorageApi,
  StorageService,
} from "@app/runtime";
import { Effect, Layer } from "effect";
import type { AppWorkerEnv } from "../env.js";

const DELETE_BATCH_SIZE = 1000;

const toStorageError =
  (operation: string, key: string) =>
  (cause: unknown): StorageError =>
    new StorageError({
      operation,
      key,
      cause,
    });

const makeStorage = (bucket: R2Bucket): StorageApi => {
  const putObject = Effect.fn("Storage.putObject")((
    key: string,
    body: Uint8Array,
    contentType?: string,
  ): Effect.Effect<void, StorageError> => {
    const storageKey = cleanStorageKey(key);
    const put = async (): Promise<void> => {
      if (contentType === undefined) {
        await bucket.put(storageKey, body);
        return;
      }
      await bucket.put(storageKey, body, { httpMetadata: { contentType } });
    };
    return Effect.tryPromise({
      try: put,
      catch: toStorageError("putObject", key),
    });
  });

  const getObject = Effect.fn("Storage.getObject")(
    (key: string): Effect.Effect<Uint8Array, StorageError | StorageNotFoundError> =>
      Effect.gen(function* () {
        const storageKey = cleanStorageKey(key);
        const object = yield* Effect.tryPromise({
          try: () => bucket.get(storageKey),
          catch: toStorageError("getObject", key),
        });
        if (object === null) {
          return yield* new StorageNotFoundError({ key });
        }
        return yield* Effect.tryPromise({
          try: () => object.bytes(),
          catch: toStorageError("getObject", key),
        });
      }),
  );

  const listKeys = Effect.fn("Storage.listKeys")(
    (prefix: string): Effect.Effect<ReadonlyArray<string>, StorageError> =>
      Effect.gen(function* () {
        const normalizedPrefix = normalizeStoragePrefix(cleanStorageKey(prefix));
        const keys: Array<string> = [];
        let cursor: string | undefined;
        for (;;) {
          const options: R2ListOptions =
            cursor === undefined
              ? { prefix: normalizedPrefix }
              : { prefix: normalizedPrefix, cursor };
          const page = yield* Effect.tryPromise({
            try: () => bucket.list(options),
            catch: toStorageError("listKeys", prefix),
          });
          for (const object of page.objects) {
            keys.push(object.key);
          }
          if (!page.truncated) {
            break;
          }
          cursor = page.cursor;
        }
        return keys;
      }),
  );

  const deletePrefix = Effect.fn("Storage.deletePrefix")(
    (prefix: string): Effect.Effect<void, StorageError> =>
      Effect.gen(function* () {
        const normalizedPrefix = normalizeStoragePrefix(cleanStorageKey(prefix));
        const keys = yield* listKeys(normalizedPrefix);
        for (let index = 0; index < keys.length; index += DELETE_BATCH_SIZE) {
          const batch = keys.slice(index, index + DELETE_BATCH_SIZE);
          const deleteBatch = async (): Promise<void> => {
            await bucket.delete(batch);
          };
          yield* Effect.tryPromise({
            try: deleteBatch,
            catch: toStorageError("deletePrefix", prefix),
          });
        }
      }),
  );

  return {
    putObject,
    getObject,
    listKeys,
    deletePrefix,
  } satisfies StorageApi;
};

export const r2StorageLayer = (bucket: R2Bucket): Layer.Layer<StorageService> =>
  Layer.sync(StorageService, () => makeStorage(bucket));

export const storageCartridge = (env: AppWorkerEnv): Cartridge<StorageService> =>
  cartridgeFromLayer("storage", r2StorageLayer(env.STORAGE));

export const makeR2StorageLayer = r2StorageLayer;
