import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import * as TestConsole from "effect/testing/TestConsole";
import { makeLoggingConfigLayer, parseLogFormat, parseLogLevel } from "../src/logging/index.js";

describe("logging config", () => {
  it("parses log format defaults and explicit overrides", () => {
    expect(parseLogFormat("", "production")).toBe("json");
    expect(parseLogFormat(undefined, "production")).toBe("json");
    expect(parseLogFormat("", "development")).toBe("pretty");
    expect(parseLogFormat("pretty", "production")).toBe("pretty");
    expect(parseLogFormat("json", "development")).toBe("json");
  });

  it("parses log levels with an info fallback", () => {
    expect(parseLogLevel(undefined)).toBe("Info");
    expect(parseLogLevel("debug")).toBe("Debug");
    expect(parseLogLevel("warning")).toBe("Warn");
    expect(parseLogLevel("error")).toBe("Error");
    expect(parseLogLevel("none")).toBe("None");
    expect(parseLogLevel("unknown")).toBe("Info");
  });

  it.effect("suppresses logs when LOG_LEVEL is none", () =>
    Effect.gen(function* () {
      yield* Effect.logError("suppressed error");
      yield* Effect.logInfo("suppressed info");

      const logs = yield* TestConsole.logLines;
      expect(logs).toEqual([]);
    }).pipe(
      Effect.provide(
        Layer.merge(
          TestConsole.layer,
          makeLoggingConfigLayer({ logLevel: "none", logFormat: "json" }),
        ),
      ),
    ),
  );
});
