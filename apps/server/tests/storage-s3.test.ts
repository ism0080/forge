import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Predicate } from "effect";
import { StorageError, StorageNotFoundError } from "@ism0080/forge-core";
import { StorageService } from "@ism0080/forge-runtime";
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
        yield* storage.putObject("sites", "../assets/./logo.png", body, "image/png");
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
        return yield* Effect.flip(storage.getObject("sites", "../etc/passwd"));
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
        const result = yield* storage.listKeys("sites", "./sites/demo/");
        yield* storage.deletePrefix("sites", "../sites/demo/");
        return result;
      }).pipe(Effect.provide(layer));

      expect(keys).toEqual(keyList);
      expect(listedPrefixes).toEqual(["sites/demo/"]);
      expect(deletedPrefixes).toEqual(["sites/demo/"]);
    }),
  );

  it.effect("maps a generic port error to StorageError with operation and bucket", () =>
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
        return yield* Effect.flip(storage.putObject("sites", "logo.png", new Uint8Array()));
      }).pipe(Effect.provide(layer));

      expect(error).toBeInstanceOf(StorageError);
      expect(Predicate.isTagged(error, "StorageError")).toBe(true);
      expect(error.operation).toBe("putObject");
      expect(error.bucket).toBe("sites");
      expect(error.key).toBe("logo.png");
    }),
  );

  it.effect("exports the storage cartridge and driver layers", () =>
    Effect.sync(() => {
      expect(storageCartridge.name).toBe("storage");
      expect(storageCartridge.layer).toBeDefined();
      expect(LocalFileStorageLayer).toBeDefined();
      expect(S3StorageLayer).toBeDefined();
    }),
  );
});
