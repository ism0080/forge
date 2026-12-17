import { Config, Context, Effect, Layer, Option, Predicate, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { StorageError, StorageNotFoundError } from "@app/core";
import {
  cleanStorageKey,
  normalizeStoragePrefix,
  type StorageApi,
  StorageService,
} from "@app/runtime";

export interface LocalFileStorageConfig {
  readonly storageRoot: string;
}

class LocalFileStorageConfigService extends Context.Service<
  LocalFileStorageConfigService,
  LocalFileStorageConfig
>()("app/LocalFileStorageConfigService") {}

const LocalFileStorageConfigLayer = Layer.effect(
  LocalFileStorageConfigService,
  Effect.gen(function* () {
    const storageRoot = yield* Config.String("STORAGE_ROOT").pipe(
      Config.withDefault("./data/storage"),
    );

    return {
      storageRoot,
    };
  }),
);

const StorageMetadataFromJson = Schema.fromJsonString(
  Schema.Struct({ contentType: Schema.String }),
);

const toStorageError =
  (operation: string, key: string) =>
  (cause: unknown): StorageError =>
    new StorageError({
      operation,
      key,
      cause,
    });

const make = Effect.gen(function* () {
  const config = yield* LocalFileStorageConfigService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const storageRoot = path.resolve(config.storageRoot);

  const isWithinRoot = (candidate: string): boolean =>
    candidate === storageRoot || candidate.startsWith(`${storageRoot}${path.sep}`);

  const resolvePath = (
    operation: string,
    key: string,
    allowRoot: boolean,
  ): Effect.Effect<string, StorageError> => {
    const cleaned = cleanStorageKey(key);
    const segments = cleaned.length === 0 ? [] : cleaned.split("/");
    const resolved = path.resolve(storageRoot, ...segments);
    if (!isWithinRoot(resolved) || (!allowRoot && resolved === storageRoot)) {
      return Effect.fail(
        new StorageError({
          operation,
          key,
          cause: new Error(`Storage path for "${key}" escapes the storage root`),
        }),
      );
    }
    return Effect.succeed(resolved);
  };

  const resolvePrefixPath = (
    operation: string,
    prefix: string,
  ): Effect.Effect<string, StorageError> => {
    const normalizedPrefix = normalizeStoragePrefix(cleanStorageKey(prefix));
    const directoryKey = normalizedPrefix.endsWith("/")
      ? normalizedPrefix.slice(0, -1)
      : normalizedPrefix;
    return resolvePath(operation, directoryKey, true);
  };

  yield* fs.makeDirectory(storageRoot, { recursive: true });

  const putObject = Effect.fn("Storage.putObject")(
    (key: string, body: Uint8Array, contentType?: string): Effect.Effect<void, StorageError> =>
      Effect.gen(function* () {
        const fullPath = yield* resolvePath("putObject", key, false);
        yield* fs.makeDirectory(path.dirname(fullPath), { recursive: true });
        yield* fs.writeFile(fullPath, body);

        if (contentType) {
          const metadataPath = `${fullPath}.meta.json`;
          const metadata = yield* Schema.encodeEffect(StorageMetadataFromJson)({ contentType });
          yield* fs.writeFileString(metadataPath, metadata);
        }
      }).pipe(Effect.mapError(toStorageError("putObject", key))),
  );

  const getObject = Effect.fn("Storage.getObject")(
    (key: string): Effect.Effect<Uint8Array, StorageError | StorageNotFoundError> =>
      Effect.gen(function* () {
        const fullPath = yield* resolvePath("getObject", key, false);
        return yield* fs
          .readFile(fullPath)
          .pipe(
            Effect.catchTag(
              "PlatformError",
              (error): Effect.Effect<never, StorageError | StorageNotFoundError> =>
                Predicate.isTagged(error.reason, "NotFound")
                  ? Effect.fail(new StorageNotFoundError({ key }))
                  : Effect.fail(toStorageError("getObject", key)(error)),
            ),
          );
      }),
  );

  const listKeys = Effect.fn("Storage.listKeys")(
    (prefix: string): Effect.Effect<ReadonlyArray<string>, StorageError> =>
      Effect.gen(function* () {
        const searchRoot = yield* resolvePrefixPath("listKeys", prefix);
        const exists = yield* fs.exists(searchRoot).pipe(Effect.orElseSucceed(() => false));
        if (!exists) {
          return [];
        }

        const searchInfo = yield* fs.stat(searchRoot);
        if (searchInfo.type !== "Directory") {
          return [];
        }

        const entries = yield* fs.readDirectory(searchRoot, { recursive: true });
        const files = yield* Effect.forEach(entries, (entry) =>
          Effect.gen(function* () {
            const fullPath = path.join(searchRoot, entry);
            const info = yield* fs.stat(fullPath);
            if (info.type !== "File" || entry.endsWith(".meta.json")) {
              return Option.none<string>();
            }
            const key = path.relative(storageRoot, fullPath).replaceAll("\\", "/");
            return Option.some(key);
          }),
        );

        return files.flatMap((file) => (Option.isSome(file) ? [file.value] : []));
      }).pipe(Effect.mapError(toStorageError("listKeys", prefix))),
  );

  const deletePrefix = Effect.fn("Storage.deletePrefix")(
    (prefix: string): Effect.Effect<void, StorageError> =>
      Effect.gen(function* () {
        const targetPath = yield* resolvePrefixPath("deletePrefix", prefix);
        const exists = yield* fs.exists(targetPath).pipe(Effect.orElseSucceed(() => false));
        if (!exists) {
          return;
        }

        const targetInfo = yield* fs.stat(targetPath);
        if (targetInfo.type !== "Directory") {
          return;
        }

        if (targetPath === storageRoot) {
          const entries = yield* fs.readDirectory(storageRoot);
          yield* Effect.forEach(entries, (entry) =>
            fs.remove(path.join(storageRoot, entry), { recursive: true }),
          );
          return;
        }

        yield* fs.remove(targetPath, { recursive: true });
      }).pipe(Effect.mapError(toStorageError("deletePrefix", prefix))),
  );

  return {
    putObject,
    getObject,
    listKeys,
    deletePrefix,
  } satisfies StorageApi;
});

export const LocalFileStorageLayer = Layer.effect(StorageService, make).pipe(
  Layer.provide(LocalFileStorageConfigLayer),
);
