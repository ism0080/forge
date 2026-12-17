import { describe, expect, it } from "@effect/vitest";
import { APP_CONFIG } from "@app/core";
import * as Effect from "effect/Effect";
import { AppStack } from "../src/index.js";

describe("AppStack", () => {
  it("builds a configured Alchemy stack definition", () => {
    const stack = AppStack();

    expect(Effect.isEffect(stack)).toBe(true);
    expect(stack.stackName).toBe(APP_CONFIG.cloud.stack);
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
      migrations: "./custom-migrations",
      assetsDirectory: "./dist",
      apiToken: "test-token",
      forceDestroy: true,
    });

    expect(Effect.isEffect(stack)).toBe(true);
    expect(stack.stackName).toBe("CustomStack");
    expect(stack.providers).toBeDefined();
    expect(stack.state).toBeDefined();
  });
});
