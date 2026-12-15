/// <reference types="@cloudflare/workers-types" />

import { describe, expect, it } from "@effect/vitest";
import type { ForgeWorkerEnv } from "../src/index.js";
import worker, { handleFetch, handleScheduled } from "../src/worker.js";

interface AssetEntry {
  readonly body: string;
  readonly contentType: string;
}

const encoder = new TextEncoder();

const makeR2Body = (key: string, text: string, contentType: string): R2ObjectBody => ({
  key,
  version: "1",
  size: encoder.encode(text).byteLength,
  etag: "test-etag",
  httpEtag: '"test-etag"',
  checksums: {
    toJSON: () => ({}),
  },
  uploaded: new Date(0),
  httpMetadata: { contentType },
  storageClass: "Standard",
  writeHttpMetadata: (headers: Headers) => {
    headers.set("content-type", contentType);
  },
  body: new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  }),
  bodyUsed: false,
  arrayBuffer: async () => encoder.encode(text).buffer,
  bytes: async () => encoder.encode(text),
  text: async () => text,
  async json<T>(): Promise<T> {
    throw new Error(`json() is not used in worker tests (${key})`);
  },
  blob: async () => new Blob([text]),
});

const makeBucket = (entries: Readonly<Record<string, AssetEntry>>): R2Bucket => ({
  head: async () => null,
  get: async (key: string) => {
    const entry = entries[key];
    if (entry === undefined) {
      return null;
    }
    return makeR2Body(key, entry.body, entry.contentType);
  },
  put: async () => {
    throw new Error("put() is not used in worker tests");
  },
  createMultipartUpload: async () => {
    throw new Error("createMultipartUpload() is not used in worker tests");
  },
  resumeMultipartUpload: () => {
    throw new Error("resumeMultipartUpload() is not used in worker tests");
  },
  delete: async () => {},
  list: async () => ({ objects: [], delimitedPrefixes: [], truncated: false }),
});

const makeDatabase = (): D1Database => ({
  prepare: () => {
    throw new Error("prepare() is not used in worker tests");
  },
  batch: async () => [],
  exec: async () => ({ count: 0, duration: 0 }),
  withSession: () => {
    throw new Error("withSession() is not used in worker tests");
  },
  dump: async () => new ArrayBuffer(0),
});

const makeEnv = (entries: Readonly<Record<string, AssetEntry>> = {}): ForgeWorkerEnv => ({
  ASSETS: makeBucket(entries),
  DB: makeDatabase(),
});

describe("Forge cloud worker", () => {
  it("reports healthy on GET /health", async () => {
    const response = await worker.fetch(new Request("https://forge.test/health"), makeEnv());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).toBe('{"healthy":true}');
  });

  it("serves static site assets from R2 under /s/:siteId/*", async () => {
    const env = makeEnv({
      "sites/demo/index.html": {
        body: "<html>demo</html>",
        contentType: "text/html; charset=utf-8",
      },
      "sites/demo/assets/app.js": {
        body: "console.log('hi')",
        contentType: "application/javascript; charset=utf-8",
      },
    });

    const asset = await handleFetch(new Request("https://forge.test/s/demo/assets/app.js"), env);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(await asset.text()).toBe("console.log('hi')");

    const index = await handleFetch(new Request("https://forge.test/s/demo/"), env);
    expect(index.status).toBe(200);
    expect(await index.text()).toBe("<html>demo</html>");
  });

  it("falls back to index.html for SPA routes", async () => {
    const env = makeEnv({
      "sites/spa/index.html": {
        body: "<html>spa shell</html>",
        contentType: "text/html; charset=utf-8",
      },
    });

    const response = await handleFetch(
      new Request("https://forge.test/s/spa/dashboard/settings"),
      env,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toBe("<html>spa shell</html>");
  });

  it("returns 404 for unknown routes, missing sites, and missing concrete assets", async () => {
    const env = makeEnv({
      "sites/spa/index.html": {
        body: "<html>spa shell</html>",
        contentType: "text/html; charset=utf-8",
      },
    });

    const unknown = await handleFetch(new Request("https://forge.test/nope"), env);
    expect(unknown.status).toBe(404);

    const missingSite = await handleFetch(new Request("https://forge.test/s/missing/"), env);
    expect(missingSite.status).toBe(404);

    const missingAsset = await handleFetch(
      new Request("https://forge.test/s/spa/assets/missing.js"),
      env,
    );
    expect(missingAsset.status).toBe(404);
    expect(await missingAsset.text()).not.toContain("spa shell");
  });

  it("returns a 501 JSON placeholder for /api routes", async () => {
    const response = await handleFetch(
      new Request("https://forge.test/api/db/posts?siteId=demo"),
      makeEnv(),
    );

    expect(response.status).toBe(501);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await response.text();
    expect(body).toContain("not_implemented");
    expect(body).toContain("D1");
    expect(body).toContain("R2");
  });

  it("exposes a scheduled handler stub", async () => {
    const controller: ScheduledController = {
      scheduledTime: 0,
      cron: "* * * * *",
      noRetry: () => {},
    };

    await expect(handleScheduled(controller, makeEnv())).resolves.toBeUndefined();
    expect(worker.scheduled).toBe(handleScheduled);
  });
});
