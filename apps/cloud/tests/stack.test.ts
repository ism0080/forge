import { describe, expect, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import type { StackSpec } from "alchemy/Stack";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { APP_CONFIG } from "@app/core";
import * as Effect from "effect/Effect";
import { AppStack } from "../src/index.js";
import { buildWorkerEnv, makeAppStackResources } from "../src/stack.js";

describe("AppStack", () => {
  it("builds a configured Alchemy stack definition", () => {
    const stack = AppStack();

    expect(Effect.isEffect(stack)).toBe(true);
    expect(stack.stackName).toBe(APP_CONFIG.cloud.stack);
    expect(APP_CONFIG.cloud.kvNamespaceName).toBe("app-template-cache");
    expect(APP_CONFIG.cloud.queueName).toBe("app-template-queue");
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
      queueName: "custom-queue",
      migrations: "./custom-migrations",
      assetsDirectory: "./dist",
      apiToken: "test-token",
      sessionSecret: "session-secret",
      cfAccessTeamDomain: "team.cloudflareaccess.com",
      cfAccessAud: "aud-123",
      logLevel: "debug",
      logFormat: "json",
      forceDestroy: true,
    });

    expect(Effect.isEffect(stack)).toBe(true);
    expect(stack.stackName).toBe("CustomStack");
    expect(stack.providers).toBeDefined();
    expect(stack.state).toBeDefined();
  });

  it("forwards queue, auth, and logging bindings into worker env", () => {
    const configured = buildWorkerEnv(
      { database: "db", bucket: "bucket", cache: "cache", queue: "queue" },
      {
        apiToken: "test-token",
        sessionSecret: "session-secret",
        cfAccessTeamDomain: "team.cloudflareaccess.com",
        cfAccessAud: "aud-123",
        logLevel: "debug",
        logFormat: "json",
      },
    );
    expect(configured).toEqual({
      DB: "db",
      STORAGE: "bucket",
      CACHE: "cache",
      QUEUE: "queue",
      API_TOKEN: "test-token",
      SESSION_SECRET: "session-secret",
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-123",
      LOG_LEVEL: "debug",
      LOG_FORMAT: "json",
    });

    const empty = buildWorkerEnv(
      { database: "db", bucket: "bucket", cache: "cache", queue: "queue" },
      {
        sessionSecret: "  ",
        cfAccessTeamDomain: "",
        cfAccessAud: " ",
        logLevel: "  ",
        logFormat: "",
      },
    );
    expect(empty).toEqual({
      DB: "db",
      STORAGE: "bucket",
      CACHE: "cache",
      QUEUE: "queue",
    });
  });

  it.effect("registers the worker as a consumer of the provisioned queue", () =>
    Effect.gen(function* () {
      const stackSpec: Omit<StackSpec, "output"> = {
        name: "TestStack",
        stage: "test",
        resources: {},
        bindings: {},
        actions: {},
      };
      const fakeProviders = {
        kind: "ProviderCollection" as const,
        get: () => undefined,
        providers: {},
      };
      yield* makeAppStackResources().pipe(
        Effect.provideService(Alchemy.Stack, stackSpec),
        Effect.provideService(Cloudflare.Providers, fakeProviders),
      );

      const resources = Object.values(stackSpec.resources);
      const queueResource = resources.find(
        (resource) => resource.Type === "Cloudflare.Queues.Queue",
      );
      const consumerResource = resources.find(
        (resource) => resource.Type === "Cloudflare.Queues.Consumer",
      );
      expect(queueResource).toBeDefined();
      expect(consumerResource).toBeDefined();
      expect(consumerResource?.LogicalId).toBe("app-template-queue-consumer");
      expect(consumerResource?.Props).toMatchObject({
        queueId: expect.anything(),
        scriptName: expect.anything(),
      });
    }),
  );
});
