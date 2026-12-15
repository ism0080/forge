import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { ForgeConfigFromJson, ForgeConfigSchema, SiteId } from "../src/index.js";

describe("ForgeConfigSchema cloud block", () => {
  it("decodes configs without a cloud block", () => {
    const config = Schema.decodeUnknownSync(ForgeConfigSchema)({
      siteId: "demo",
      entry: ".",
      apiBaseUrl: "https://example.com",
      spa: true,
    });

    expect(config.cloud).toBeUndefined();
    expect(config.siteId).toBe("demo");
  });

  it("decodes a full cloud block", () => {
    const config = Schema.decodeUnknownSync(ForgeConfigSchema)({
      siteId: "demo",
      entry: "dist",
      apiBaseUrl: "https://example.com",
      cloud: {
        stack: "packages/cloud/alchemy.run.ts",
        stage: "prod",
        workerName: "forge-server",
        bucketName: "forge-sites",
        databaseName: "forge-db",
        migrations: "packages/cloud/migrations",
        assetsDirectory: "dist",
      },
    });

    expect(config.cloud).toEqual({
      stack: "packages/cloud/alchemy.run.ts",
      stage: "prod",
      workerName: "forge-server",
      bucketName: "forge-sites",
      databaseName: "forge-db",
      migrations: "packages/cloud/migrations",
      assetsDirectory: "dist",
    });
  });

  it("decodes a partial cloud block", () => {
    const config = Schema.decodeUnknownSync(ForgeConfigSchema)({
      siteId: "demo",
      entry: ".",
      apiBaseUrl: "https://example.com",
      cloud: {
        stage: "preview",
      },
    });

    expect(config.cloud?.stage).toBe("preview");
    expect(config.cloud?.workerName).toBeUndefined();
  });

  it("round-trips a cloud block through JSON", () => {
    const encoded = Schema.encodeSync(ForgeConfigFromJson)({
      siteId: SiteId.make("demo"),
      entry: "dist",
      apiBaseUrl: "https://example.com",
      cloud: {
        stack: "alchemy.run.ts",
        stage: "staging",
        workerName: "custom-worker",
      },
    });

    const decoded = Schema.decodeUnknownSync(ForgeConfigFromJson)(encoded);

    expect(decoded.cloud?.stack).toBe("alchemy.run.ts");
    expect(decoded.cloud?.stage).toBe("staging");
    expect(decoded.cloud?.workerName).toBe("custom-worker");
  });
});
