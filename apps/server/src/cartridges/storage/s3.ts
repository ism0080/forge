import * as S3 from "@distilled.cloud/s3";
import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import {
  Config,
  Context,
  Effect,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
} from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { StorageError, StorageNotFoundError } from "@app/core";
import {
  cleanStorageKey,
  normalizeStoragePrefix,
  type StorageApi,
  StorageService,
} from "@app/runtime";

export class S3ObjectStoreError extends Schema.TaggedError<
  S3ObjectStoreError,
  { readonly brand: unique symbol }
>()("S3ObjectStoreError", {
  operation: Schema.String,
  key: Schema.String,
  notFound: Schema.Boolean,
  cause: Schema.Defect(),
}) {}

export interface S3ObjectStoreApi {
  readonly putObject: (
    key: string,
    body: Uint8Array,
    contentType?: string,
  ) => Effect.Effect<void, S3ObjectStoreError>;
  readonly getObject: (key: string) => Effect.Effect<Uint8Array, S3ObjectStoreError>;
  readonly listKeys: (prefix: string) => Effect.Effect<ReadonlyArray<string>, S3ObjectStoreError>;
  readonly deletePrefix: (prefix: string) => Effect.Effect<void, S3ObjectStoreError>;
}

export class S3ObjectStoreService extends Context.Service<S3ObjectStoreService, S3ObjectStoreApi>()(
  "app/S3ObjectStoreService",
) {}

export interface S3StorageConfig {
  readonly endpoint: string | undefined;
  readonly bucket: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export class S3StorageConfigService extends Context.Service<
  S3StorageConfigService,
  S3StorageConfig
>()("app/S3StorageConfigService") {}

const S3StorageConfigLayer = Layer.effect(
  S3StorageConfigService,
  Effect.gen(function* () {
    const endpointValue = Option.getOrUndefined(yield* Config.option(Config.String("S3_ENDPOINT")));
    const bucket = yield* Config.String("S3_BUCKET");
    const region = yield* Config.String("S3_REGION").pipe(Config.withDefault("us-east-1"));
    const accessKeyId = yield* Config.String("S3_ACCESS_KEY_ID");
    const secretAccessKey = yield* Config.String("S3_SECRET_ACCESS_KEY");

    return {
      endpoint:
        endpointValue === undefined || endpointValue.length === 0 ? undefined : endpointValue,
      bucket,
      region,
      accessKeyId,
      secretAccessKey,
    };
  }),
);

const DELETE_BATCH_SIZE = 1000;

const isNoSuchKey = (cause: unknown): boolean => Predicate.isTagged(cause, "NoSuchKey");

const toObjectStoreError =
  (operation: string, key: string) =>
  (cause: unknown): S3ObjectStoreError =>
    new S3ObjectStoreError({
      operation,
      key,
      notFound: isNoSuchKey(cause),
      cause,
    });

const S3RuntimeLive = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* S3StorageConfigService;
    const credentialsLayer = Layer.succeed(
      Credentials,
      Effect.succeed({
        accessKeyId: Redacted.make(config.accessKeyId),
        secretAccessKey: Redacted.make(config.secretAccessKey),
        sessionToken: undefined,
        region: config.region,
      }),
    );
    const endpoint = config.endpoint;
    const endpointLayer =
      endpoint === undefined ? Layer.empty : Layer.succeed(Endpoint, Effect.succeed(endpoint));

    return Layer.mergeAll(FetchHttpClient.layer, credentialsLayer, endpointLayer);
  }),
).pipe(Layer.provideMerge(S3StorageConfigLayer));

const makeObjectStore = Effect.gen(function* () {
  const config = yield* S3StorageConfigService;
  const putObjectOperation = yield* S3.putObject;
  const getObjectOperation = yield* S3.getObject;
  const listObjectsV2Operation = yield* S3.listObjectsV2;
  const deleteObjectsOperation = yield* S3.deleteObjects;
  const bucket = config.bucket;

  const putObject = Effect.fn("S3ObjectStore.putObject")(
    (
      key: string,
      body: Uint8Array,
      contentType?: string,
    ): Effect.Effect<void, S3ObjectStoreError> =>
      putObjectOperation({
        Bucket: bucket,
        Key: cleanStorageKey(key),
        Body: body,
        ContentType: contentType,
      }).pipe(
        Effect.flatMap(() => Effect.void),
        Effect.mapError(toObjectStoreError("putObject", key)),
      ),
  );

  const getObject = Effect.fn("S3ObjectStore.getObject")(
    (key: string): Effect.Effect<Uint8Array, S3ObjectStoreError> =>
      Effect.gen(function* () {
        const response = yield* getObjectOperation({
          Bucket: bucket,
          Key: cleanStorageKey(key),
        }).pipe(Effect.mapError(toObjectStoreError("getObject", key)));

        const body = response.Body;
        if (body === undefined) {
          return yield* new S3ObjectStoreError({
            operation: "getObject",
            key,
            notFound: false,
            cause: new Error(`S3 getObject response for "${key}" had no body`),
          });
        }

        return yield* Stream.mkUint8Array(body).pipe(
          Effect.mapError(toObjectStoreError("getObject", key)),
        );
      }),
  );

  const listKeys = Effect.fn("S3ObjectStore.listKeys")(
    (prefix: string): Effect.Effect<ReadonlyArray<string>, S3ObjectStoreError> =>
      Effect.gen(function* () {
        const keys: Array<string> = [];
        let continuationToken: string | undefined;
        for (;;) {
          const response = yield* listObjectsV2Operation({
            Bucket: bucket,
            Prefix: normalizeStoragePrefix(cleanStorageKey(prefix)),
            ContinuationToken: continuationToken,
          }).pipe(Effect.mapError(toObjectStoreError("listKeys", prefix)));

          for (const object of response.Contents ?? []) {
            if (object.Key !== undefined) {
              keys.push(object.Key);
            }
          }

          const nextToken = response.NextContinuationToken;
          if (nextToken === undefined) {
            break;
          }
          continuationToken = nextToken;
        }
        return keys;
      }),
  );

  const deletePrefix = Effect.fn("S3ObjectStore.deletePrefix")(
    (prefix: string): Effect.Effect<void, S3ObjectStoreError> =>
      Effect.gen(function* () {
        const normalizedPrefix = normalizeStoragePrefix(cleanStorageKey(prefix));
        const keys = yield* listKeys(normalizedPrefix).pipe(
          Effect.mapError(
            (error) =>
              new S3ObjectStoreError({
                operation: "deletePrefix",
                key: prefix,
                notFound: error.notFound,
                cause: error.cause,
              }),
          ),
        );

        for (let index = 0; index < keys.length; index += DELETE_BATCH_SIZE) {
          const batch = keys.slice(index, index + DELETE_BATCH_SIZE);
          const response = yield* deleteObjectsOperation({
            Bucket: bucket,
            Delete: { Objects: batch.map((key) => ({ Key: key })) },
          }).pipe(Effect.mapError(toObjectStoreError("deletePrefix", prefix)));

          const errors = response.Errors ?? [];
          if (errors.length > 0) {
            const failedKeys = errors.map((error) => error.Key ?? "<unknown>");
            return yield* new S3ObjectStoreError({
              operation: "deletePrefix",
              key: prefix,
              notFound: false,
              cause: new Error(`S3 deleteObjects failed for keys: ${failedKeys.join(", ")}`),
            });
          }
        }
      }),
  );

  return {
    putObject,
    getObject,
    listKeys,
    deletePrefix,
  } satisfies S3ObjectStoreApi;
});

export const SdkS3ObjectStoreLayer: Layer.Layer<S3ObjectStoreService, Config.ConfigError, never> =
  Layer.effect(S3ObjectStoreService, makeObjectStore).pipe(Layer.provide(S3RuntimeLive));

const toStorageError =
  (key: string) =>
  (error: S3ObjectStoreError): StorageError =>
    new StorageError({
      operation: error.operation,
      key,
      cause: error,
    });

const toGetObjectError =
  (key: string) =>
  (error: S3ObjectStoreError): StorageError | StorageNotFoundError =>
    error.notFound
      ? new StorageNotFoundError({ key })
      : new StorageError({
          operation: error.operation,
          key,
          cause: error,
        });

const make = Effect.gen(function* () {
  const store = yield* S3ObjectStoreService;

  const putObject = Effect.fn("Storage.putObject")(
    (key: string, body: Uint8Array, contentType?: string): Effect.Effect<void, StorageError> =>
      store
        .putObject(cleanStorageKey(key), body, contentType)
        .pipe(Effect.mapError(toStorageError(key))),
  );

  const getObject = Effect.fn("Storage.getObject")(
    (key: string): Effect.Effect<Uint8Array, StorageError | StorageNotFoundError> =>
      store.getObject(cleanStorageKey(key)).pipe(Effect.mapError(toGetObjectError(key))),
  );

  const listKeys = Effect.fn("Storage.listKeys")(
    (prefix: string): Effect.Effect<ReadonlyArray<string>, StorageError> =>
      store
        .listKeys(normalizeStoragePrefix(cleanStorageKey(prefix)))
        .pipe(Effect.mapError(toStorageError(prefix))),
  );

  const deletePrefix = Effect.fn("Storage.deletePrefix")(
    (prefix: string): Effect.Effect<void, StorageError> =>
      store
        .deletePrefix(normalizeStoragePrefix(cleanStorageKey(prefix)))
        .pipe(Effect.mapError(toStorageError(prefix))),
  );

  return {
    putObject,
    getObject,
    listKeys,
    deletePrefix,
  } satisfies StorageApi;
});

export const StorageOverS3Layer = Layer.effect(StorageService, make);

export const S3StorageLayer = StorageOverS3Layer.pipe(Layer.provide(SdkS3ObjectStoreLayer));
