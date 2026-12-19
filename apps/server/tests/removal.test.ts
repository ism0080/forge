import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import * as TestConsole from "effect/testing/TestConsole";
import { CacheService, MailService, NoopMailLayer } from "@app/runtime";
import { cacheCartridge } from "../src/cartridges/index.js";

describe("cartridge removal", () => {
  it.effect("cuts the mail cartridge at the seam by providing NoopMailLayer", () =>
    Effect.gen(function* () {
      // Mirrors RequiredServicesLive in main.ts with mailCartridge absent and
      // NoopMailLayer provided at the seam alongside another cartridge.
      const mail = yield* MailService;
      const cache = yield* CacheService;

      yield* mail.send({
        to: "recipient@example.com",
        subject: "Hello from Forge",
        text: "Body",
      });

      yield* cache.set("removal-proof", "cached", "1 minute");
      const cached = yield* cache.get("removal-proof");
      expect(Option.getOrUndefined(cached)).toBe("cached");

      const logs = yield* TestConsole.logLines;
      expect(logs).toHaveLength(0);
    }).pipe(Effect.provide(Layer.mergeAll(cacheCartridge.layer, NoopMailLayer, TestConsole.layer))),
  );
});
