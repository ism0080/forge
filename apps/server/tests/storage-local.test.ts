import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ConfigProvider, Effect, Layer } from "effect";
import type { ConfigError } from "effect/Config";
import type { PlatformError } from "effect/PlatformError";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StorageService } from "@app/runtime";
import { LocalFileStorageLayer } from "../src/cartridges/storage/local-file.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const provideLocalStorage = <A, E>(
  use: (root: string) => Effect.Effect<A, E, StorageService>,
): Effect.Effect<A, E | ConfigError | PlatformError> => {
  const root = mkdtempSync(join(tmpdir(), "app-storage-"));
  const config = ConfigProvider.layer(ConfigProvider.fromUnknown({ STORAGE_ROOT: root }));
  const layer = LocalFileStorageLayer.pipe(Layer.provide([config, NodeServices.layer]));
  return use(root).pipe(
    Effect.provide(layer),
    Effect.ensuring(Effect.sync(() => rmSync(root, { recursive: true, force: true }))),
  );
};

describe("local file storage", () => {
  it.effect("deletePrefix deletes directory contents while preserving exact-match file keys", () =>
    Effect.gen(function* () {
      yield* provideLocalStorage(() =>
        Effect.gen(function* () {
          const storage = yield* StorageService;
          const body = encoder.encode("child");
          yield* storage.putObject("foo/a.txt", body);
          yield* storage.putObject("foobar.txt", body);

          expect(yield* storage.listKeys("foo")).toEqual(["foo/a.txt"]);

          yield* storage.deletePrefix("foo");
          expect(yield* storage.listKeys("")).toEqual(["foobar.txt"]);
        }),
      );

      yield* provideLocalStorage(() =>
        Effect.gen(function* () {
          const storage = yield* StorageService;
          yield* storage.putObject("foo", encoder.encode("exact"));

          expect(yield* storage.listKeys("foo")).toEqual([]);

          yield* storage.deletePrefix("foo");
          const loaded = yield* storage.getObject("foo");
          expect(decoder.decode(loaded)).toBe("exact");
        }),
      );
    }),
  );

  it.effect("deletePrefix with an empty prefix clears objects without removing storageRoot", () =>
    provideLocalStorage((root) =>
      Effect.gen(function* () {
        const storage = yield* StorageService;
        const body = encoder.encode("data");
        yield* storage.putObject("a.txt", body);
        yield* storage.putObject("nested/b.txt", body);

        yield* storage.deletePrefix("");

        expect(yield* storage.listKeys("")).toEqual([]);
        expect(existsSync(root)).toBe(true);
        expect(existsSync(join(root, "a.txt"))).toBe(false);
        expect(existsSync(join(root, "nested"))).toBe(false);
      }),
    ),
  );
});
