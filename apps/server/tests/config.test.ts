import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Option, Redacted } from "effect";
import { AuthConfigService, serverConfig } from "@app/runtime";

const configLayer = (values: Readonly<Record<string, string>>) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown(values));

describe("serverConfig", () => {
  it.effect("reads single-app defaults", () =>
    Effect.gen(function* () {
      const config = yield* serverConfig;
      expect(config.port).toBe(8787);
      expect(config.host).toBe("0.0.0.0");
      expect(config.databasePath).toBe("./data/app.db");
      expect(Option.isNone(config.staticDir)).toBe(true);
      expect(Option.isNone(config.apiToken)).toBe(true);
    }).pipe(Effect.provide(configLayer({}))),
  );

  it.effect("reads overrides from the environment", () =>
    Effect.gen(function* () {
      const config = yield* serverConfig;
      expect(config.port).toBe(9000);
      expect(config.host).toBe("127.0.0.1");
      expect(config.databasePath).toBe("./tmp/custom.db");
      expect(Option.getOrNull(config.staticDir)).toBe("./public");
      const token = Option.getOrNull(config.apiToken);
      expect(token).toBeDefined();
      if (token !== null) {
        expect(Redacted.value(token)).toBe("secret");
      }
    }).pipe(
      Effect.provide(
        configLayer({
          PORT: "9000",
          HOST: "127.0.0.1",
          DATABASE_PATH: "./tmp/custom.db",
          STATIC_DIR: "./public",
          API_TOKEN: "secret",
        }),
      ),
    ),
  );
});

describe("AuthConfigService", () => {
  it.effect("normalizes an empty API_TOKEN to none", () =>
    Effect.gen(function* () {
      const config = yield* AuthConfigService;
      expect(Option.isNone(config.apiToken)).toBe(true);
    }).pipe(
      Effect.provide(
        AuthConfigService.layer.pipe(Layer.provide(configLayer({ API_TOKEN: "   " }))),
      ),
    ),
  );

  it.effect("reads API_TOKEN as a redacted token", () =>
    Effect.gen(function* () {
      const config = yield* AuthConfigService;
      const token = Option.getOrNull(config.apiToken);
      expect(token).toBeDefined();
      if (token !== null) {
        expect(Redacted.value(token)).toBe("secret");
      }
    }).pipe(
      Effect.provide(
        AuthConfigService.layer.pipe(Layer.provide(configLayer({ API_TOKEN: "secret" }))),
      ),
    ),
  );
});
