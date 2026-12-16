import { StorageError, StorageNotFoundError } from "@ism0080/forge-core";
import { type StorageApi, StorageService } from "@ism0080/forge-runtime";
import { Effect, Layer } from "effect";

const DELETE_BATCH_SIZE = 1000;

const toStorageError =
  (operation: string, bucket: string, key: string) =>
  (cause: unknown): StorageError =>
    new StorageError({
      operation,
      bucket,
      key,
      cause,
    });

const makeStorage = (bucket: R2Bucket): StorageApi => {
  const putObject = Effect.fn("Storage.putObject")((
    bucketName: string,
    key: string,
    body: Uint8Array,
    contentType?: string,
  ): Effect.Effect<void, StorageError> => {
    const put = async (): Promise<void> => {
      if (contentType === undefined) {
        await bucket.put(key, body);
        return;
      }
      await bucket.put(key, body, { httpMetadata: { contentType } });
    };
    return Effect.tryPromise({
      try: put,
      catch: toStorageError("putObject", bucketName, key),
    });
  });

  const getObject = Effect.fn("Storage.getObject")(
    (
      bucketName: string,
      key: string,
    ): Effect.Effect<Uint8Array, StorageError | StorageNotFoundError> =>
      Effect.gen(function* () {
        const object = yield* Effect.tryPromise({
          try: () => bucket.get(key),
          catch: toStorageError("getObject", bucketName, key),
        });
        if (object === null) {
          return yield* new StorageNotFoundError({ bucket: bucketName, key });
        }
        return yield* Effect.tryPromise({
          try: () => object.bytes(),
          catch: toStorageError("getObject", bucketName, key),
        });
      }),
  );

  const listKeys = Effect.fn("Storage.listKeys")(
    (bucketName: string, prefix: string): Effect.Effect<ReadonlyArray<string>, StorageError> =>
      Effect.gen(function* () {
        const keys: Array<string> = [];
        let cursor: string | undefined;
        for (;;) {
          const options: R2ListOptions = cursor === undefined ? { prefix } : { prefix, cursor };
          const page = yield* Effect.tryPromise({
            try: () => bucket.list(options),
            catch: toStorageError("listKeys", bucketName, prefix),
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
    (bucketName: string, prefix: string): Effect.Effect<void, StorageError> =>
      Effect.gen(function* () {
        const normalizedPrefix =
          prefix.length === 0 || prefix.endsWith("/") ? prefix : `${prefix}/`;
        const keys = yield* listKeys(bucketName, normalizedPrefix);
        for (let index = 0; index < keys.length; index += DELETE_BATCH_SIZE) {
          const batch = keys.slice(index, index + DELETE_BATCH_SIZE);
          const deleteBatch = async (): Promise<void> => {
            await bucket.delete(batch);
          };
          yield* Effect.tryPromise({
            try: deleteBatch,
            catch: toStorageError("deletePrefix", bucketName, prefix),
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

export const makeR2StorageLayer = (bucket: R2Bucket): Layer.Layer<StorageService> =>
  Layer.sync(StorageService, () => makeStorage(bucket));
