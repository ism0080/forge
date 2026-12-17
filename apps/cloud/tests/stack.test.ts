import { describe, expect, it } from "@effect/vitest";
import { APP_CONFIG } from "@app/core";
import * as Effect from "effect/Effect";
import { AppStack } from "../src/index.js";
import { buildWorkerEnv } from "../src/stack.js";

describe("AppStack", () => {
  it("builds a configured Alchemy stack definition", () => {
    const stack = AppStack();

    expect(Effect.isEffect(stack)).toBe(true);
    expect(stack.stackName).toBe(APP_CONFIG.cloud.stack);
    expect(APP_CONFIG.cloud.kvNamespaceName).toBe("app-template-cache");
    expect(stack.providers).toBeDefined();
    expect(stack.state).toBeDefined();
  });

  it("accepts custom cloud configuration overrides", () => {
    const stack = AppStack({
      stack: "CustomStack",
      stage: "preview",
      workerName: "custom-worker",
      bucketName: "custom-sites",
      databaseName: "custom-db",
      kvNamespaceName: "custom-cache",
      migrations: "./custom-migrations",
      assetsDirectory: "./dist",
      apiToken: "test-token",
      logLevel: "debug",
      logFormat: "json",
      forceDestroy: true,
    });

    expect(Effect.isEffect(stack)).toBe(true);
    expect(stack.stackName).toBe("CustomStack");
    expect(stack.providers).toBeDefined();
    expect(stack.state).toBeDefined();
  });

  it("forwards non-empty LOG_LEVEL and LOG_FORMAT into worker bindings", () => {
    const configured = buildWorkerEnv(
      { database: "db", bucket: "bucket", cache: "cache" },
      {
        apiToken: "test-token",
        logLevel: "debug",
        logFormat: "json",
      },
    );
    expect(configured).toEqual({
      DB: "db",
      STORAGE: "bucket",
      CACHE: "cache",
      API_TOKEN: "test-token",
      LOG_LEVEL: "debug",
      LOG_FORMAT: "json",
    });

    const empty = buildWorkerEnv(
      { database: "db", bucket: "bucket", cache: "cache" },
      { logLevel: "  ", logFormat: "" },
    );
    expect(empty).toEqual({ DB: "db", STORAGE: "bucket", CACHE: "cache" });
  });
});
