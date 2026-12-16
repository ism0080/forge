import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CliError } from "@ism0080/forge-core";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { readCliVersion, readForgeConfig, readForgeConfigOptional } from "../src/config.js";

const validConfigJson = `{
  "siteId": "demo",
  "entry": "dist",
  "apiBaseUrl": "https://example.com",
  "spa": true
}`;

describe("readForgeConfig", () => {
  it.effect("reads and decodes forge.json", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${dir}/forge.json`, validConfigJson);

      const config = yield* readForgeConfig(dir);

      expect(config.siteId).toBe("demo");
      expect(config.entry).toBe("dist");
      expect(config.apiBaseUrl).toBe("https://example.com");
      expect(config.spa).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when forge.json is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();

      const error = yield* readForgeConfig(dir).pipe(Effect.flip);

      expect(error).toBeInstanceOf(CliError);
      expect(error.message).toBe("Unable to read forge.json");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when forge.json is invalid JSON", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${dir}/forge.json`, "{ not valid json");

      const error = yield* readForgeConfig(dir).pipe(Effect.flip);

      expect(error).toBeInstanceOf(CliError);
      expect(error.message).toBe("Invalid forge.json");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("readForgeConfigOptional", () => {
  it.effect("returns some for an existing valid config", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${dir}/forge.json`, validConfigJson);

      const result = yield* readForgeConfigOptional(dir);

      expect(Option.isSome(result)).toBe(true);
      const config = Option.getOrThrow(result);
      expect(config.siteId).toBe("demo");
      expect(config.entry).toBe("dist");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("returns none when forge.json is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();

      const result = yield* readForgeConfigOptional(dir);

      expect(Option.isNone(result)).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when forge.json is invalid JSON", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${dir}/forge.json`, "{ not valid json");

      const error = yield* readForgeConfigOptional(dir).pipe(Effect.flip);

      expect(error).toBeInstanceOf(CliError);
      expect(error.message).toBe("Invalid forge.json");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("readCliVersion", () => {
  it("reads the version from package.json", () => {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const match = raw.match(/"version":\s*"([^"]+)"/);

    expect(match?.[1]).toBeDefined();
    expect(readCliVersion()).toBe(match?.[1]);
  });
});
