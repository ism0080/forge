import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider } from "effect";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { readCliVersion, resolveApiBaseUrl, resolveApiToken } from "../src/config.js";

describe("resolveApiBaseUrl", () => {
  it.effect("prefers the flag over the environment", () =>
    Effect.gen(function* () {
      const url = yield* resolveApiBaseUrl(Option.some("https://flag.test"));
      expect(url).toBe("https://flag.test");
    }).pipe(
      Effect.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ API_BASE_URL: "https://env.test" })),
      ),
    ),
  );

  it.effect("reads API_BASE_URL from the environment", () =>
    Effect.gen(function* () {
      const fromEnv = yield* resolveApiBaseUrl(Option.none());
      expect(fromEnv).toBe("https://env.test");
    }).pipe(
      Effect.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ API_BASE_URL: "https://env.test" })),
      ),
    ),
  );

  it.effect("uses the local default when API_BASE_URL is unset", () =>
    Effect.gen(function* () {
      const url = yield* resolveApiBaseUrl(Option.none());
      expect(url).toBe("http://localhost:8787");
    }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({})))),
  );
});

describe("resolveApiToken", () => {
  it.effect("prefers the flag over API_TOKEN", () =>
    Effect.gen(function* () {
      const token = yield* resolveApiToken(Option.some("flag-token"));
      expect(Option.getOrNull(token)).toBe("flag-token");
    }).pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ API_TOKEN: "env-token" }))),
    ),
  );

  it.effect("reads API_TOKEN from the environment", () =>
    Effect.gen(function* () {
      const token = yield* resolveApiToken(Option.none());
      expect(Option.getOrNull(token)).toBe("env-token");
    }).pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ API_TOKEN: "env-token" }))),
    ),
  );

  it.effect("returns none when no token is configured", () =>
    Effect.gen(function* () {
      const token = yield* resolveApiToken(Option.none());
      expect(Option.isNone(token)).toBe(true);
    }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ API_TOKEN: "" })))),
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
