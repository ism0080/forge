import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ForgeStack } from "../src/index.js";

describe("ForgeStack", () => {
  it("builds a configured Alchemy stack definition", () => {
    const stack = ForgeStack();

    expect(Effect.isEffect(stack)).toBe(true);
    expect(stack.stackName).toBe("Forge");
    expect(stack.providers).toBeDefined();
    expect(stack.state).toBeDefined();
  });

  it("accepts custom cloud configuration overrides", () => {
    const stack = ForgeStack({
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
