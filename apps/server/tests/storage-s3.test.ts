import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { StorageError, StorageNotFoundError } from "@app/core";
import { StorageService } from "@app/runtime";
import {
  S3ObjectStoreError,
  S3ObjectStoreService,
  StorageOverS3Layer,
} from "../src/cartridges/storage/s3.js";
import {
  LocalFileStorageLayer,
  S3StorageLayer,
  storageCartridge,
} from "../src/cartridges/storage/index.js";

describe("S3 storage", () => {
  it.effect("putObject cleans the key and forwards contentType", () =>
    Effect.gen(function* () {
      const calls: Array<{
        readonly key: string;
        readonly body: Uint8Array;
        readonly contentType: string | undefined;
      }> = [];
      const body = new TextEncoder().encode("hello");
      const layer = StorageOverS3Layer.pipe(
        Layer.provide(
          Layer.succeed(S3ObjectStoreService, {
            putObject: (
              key: string,
              receivedBody: Uint8Array,
              contentType?: string,
            ): Effect.Effect<void, S3ObjectStoreError> =>
              Effect.sync(() => {
                calls.push({ key, body: receivedBody, contentType });
              }),
            getObject: (): Effect.Effect<Uint8Array, S3ObjectStoreError> =>
              Effect.die(new Error("unused")),
            listKeys: (): Effect.Effect<ReadonlyArray<string>, S3ObjectStoreError> =>
              Effect.succeed([]),
            deletePrefix: (): Effect.Effect<void, S3ObjectStoreError> => Effect.void,
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const storage = yield* StorageService;
        yield* storage.putObject("../assets/./logo.png", body, "image/png");
      }).pipe(Effect.provide(layer));

      expect(calls).toHaveLength(1);
      expect(calls[0]?.key).toBe("assets/logo.png");
      expect(calls[0]?.body).toBe(body);
      expect(calls[0]?.contentType).toBe("image/png");
    }),
  );

  it.effect("getObject sanitizes the key and maps notFound to StorageNotFoundError", () =>
    Effect.gen(function* () {
      const requestedKeys: Array<string> = [];
      const notFoundError = new S3ObjectStoreError({
        operation: "getObject",
        key: "etc/passwd",
        notFound: true,
        cause: new Error("NoSuchKey"),
      });
      const layer = StorageOverS3Layer.pipe(
        Layer.provide(
          Layer.succeed(S3ObjectStoreService, {
            putObject: (): Effect.Effect<void, S3ObjectStoreError> => Effect.void,
            getObject: (key: string): Effect.Effect<Uint8Array, S3ObjectStoreError> =>
              Effect.gen(function* () {
                requestedKeys.push(key);
                return yield* notFoundError;
              }),
            listKeys: (): Effect.Effect<ReadonlyArray<string>, S3ObjectStoreError> =>
              Effect.succeed([]),
            deletePrefix: (): Effect.Effect<void, S3ObjectStoreError> => Effect.void,
          }),
        ),
      );

      const error = yield* Effect.gen(function* () {
        const storage = yield* StorageService;
        return yield* Effect.flip(storage.getObject("../etc/passwd"));
      }).pipe(Effect.provide(layer));

      expect(requestedKeys).toEqual(["etc/passwd"]);
      expect(Predicate.isTagged(error, "StorageNotFoundError")).toBe(true);
      expect(error).toBeInstanceOf(StorageNotFoundError);
    }),
  );

  it.effect("listKeys returns port keys and deletePrefix delegates the cleaned prefix", () =>
    Effect.gen(function* () {
      const listedPrefixes: Array<string> = [];
      const deletedPrefixes: Array<string> = [];
      // Directory-prefix semantics match the local driver: sibling keys like
      // "sites/demo.txt" are excluded by the trailing slash.
      const keyList = ["sites/demo/index.html", "sites/demo/forge.json"];
      const layer = StorageOverS3Layer.pipe(
        Layer.provide(
          Layer.succeed(S3ObjectStoreService, {
            putObject: (): Effect.Effect<void, S3ObjectStoreError> => Effect.void,
            getObject: (): Effect.Effect<Uint8Array, S3ObjectStoreError> =>
              Effect.die(new Error("unused")),
            listKeys: (prefix: string): Effect.Effect<ReadonlyArray<string>, S3ObjectStoreError> =>
              Effect.sync(() => {
                listedPrefixes.push(prefix);
                return keyList;
              }),
            deletePrefix: (prefix: string): Effect.Effect<void, S3ObjectStoreError> =>
              Effect.sync(() => {
                deletedPrefixes.push(prefix);
              }),
          }),
        ),
      );

      const keys = yield* Effect.gen(function* () {
        const storage = yield* StorageService;
        const result = yield* storage.listKeys("./sites/demo/");
        yield* storage.deletePrefix("../sites/demo/");
        return result;
      }).pipe(Effect.provide(layer));

      expect(keys).toEqual(keyList);
      expect(listedPrefixes).toEqual(["sites/demo/"]);
      expect(deletedPrefixes).toEqual(["sites/demo/"]);
    }),
  );

  it.effect("maps a generic port error to StorageError with operation and key", () =>
    Effect.gen(function* () {
      const cause = new Error("network down");
      const layer = StorageOverS3Layer.pipe(
        Layer.provide(
          Layer.succeed(S3ObjectStoreService, {
            putObject: (): Effect.Effect<void, S3ObjectStoreError> =>
              Effect.fail(
                new S3ObjectStoreError({
                  operation: "putObject",
                  key: "logo.png",
                  notFound: false,
                  cause,
                }),
              ),
            getObject: (): Effect.Effect<Uint8Array, S3ObjectStoreError> =>
              Effect.die(new Error("unused")),
            listKeys: (): Effect.Effect<ReadonlyArray<string>, S3ObjectStoreError> =>
              Effect.succeed([]),
            deletePrefix: (): Effect.Effect<void, S3ObjectStoreError> => Effect.void,
          }),
        ),
      );

      const error = yield* Effect.gen(function* () {
        const storage = yield* StorageService;
        return yield* Effect.flip(storage.putObject("logo.png", new Uint8Array()));
      }).pipe(Effect.provide(layer));

      expect(error).toBeInstanceOf(StorageError);
      expect(Predicate.isTagged(error, "StorageError")).toBe(true);
      expect(error.operation).toBe("putObject");
      expect(error.key).toBe("logo.png");
    }),
  );

  it.effect("deletePrefix fails when deleteObjects reports partial errors", () => {
    const fakeFetch: typeof globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (request.method === "GET" && url.searchParams.get("list-type") === "2") {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>test-bucket</Name>
  <Prefix>sites/demo/</Prefix>
  <KeyCount>1</KeyCount>
  <MaxKeys>1000</MaxKeys>
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>sites/demo/a.txt</Key>
  </Contents>
</ListBucketResult>`,
          { status: 200, headers: { "content-type": "application/xml" } },
        );
      }
      if (request.method === "POST" && url.searchParams.has("delete")) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Error>
    <Key>sites/demo/a.txt</Key>
    <Code>AccessDenied</Code>
    <Message>Access Denied</Message>
  </Error>
</DeleteResult>`,
          { status: 200, headers: { "content-type": "application/xml" } },
        );
      }
      return new Response("unexpected request", { status: 500 });
    };

    const config = ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        S3_BUCKET: "test-bucket",
        S3_REGION: "us-east-1",
        S3_ACCESS_KEY_ID: "test-key",
        S3_SECRET_ACCESS_KEY: "test-secret",
        S3_ENDPOINT: "https://s3.test",
      }),
    );
    const layer = S3StorageLayer.pipe(Layer.provide(config));

    return Effect.gen(function* () {
      const error = yield* Effect.gen(function* () {
        const storage = yield* StorageService;
        return yield* Effect.flip(storage.deletePrefix("sites/demo/"));
      }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, fakeFetch));

      expect(error).toBeInstanceOf(StorageError);
      expect(error.operation).toBe("deletePrefix");
      expect(error.key).toBe("sites/demo/");
      expect(error.cause).toBeInstanceOf(S3ObjectStoreError);
      if (error.cause instanceof S3ObjectStoreError) {
        expect(String(error.cause.cause)).toContain("sites/demo/a.txt");
      }
    });
  });

  it.effect("exports the storage cartridge and driver layers", () =>
    Effect.sync(() => {
      expect(storageCartridge.name).toBe("storage");
      expect(storageCartridge.layer).toBeDefined();
      expect(LocalFileStorageLayer).toBeDefined();
      expect(S3StorageLayer).toBeDefined();
    }),
  );
});
