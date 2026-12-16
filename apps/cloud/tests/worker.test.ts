/// <reference types="@cloudflare/workers-types" />

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Predicate, Schema } from "effect";
import {
  DbCreateResponseSchema,
  DbListResponseSchema,
  JobListResponseSchema,
  JobResponseSchema,
  SiteId,
} from "@ism0080/forge-core";
import { DbEventsInMemoryLayer, SchemaMigrationError, SchemaService } from "@ism0080/forge-runtime";
import * as dbCartridges from "../src/cartridges/db.js";
import type { ForgeWorkerEnv } from "../src/index.js";
import worker, { handleFetch, handleScheduled } from "../src/worker.js";

interface AssetEntry {
  readonly body: string | Uint8Array;
  readonly contentType: string;
}

interface StoredObject {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const migrationSql = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");

const toBytes = (body: string | Uint8Array): Uint8Array =>
  body instanceof Uint8Array ? new Uint8Array(body) : encoder.encode(body);

const makeR2Checksums = (): R2Checksums => ({
  toJSON: () => ({}),
});

const makeR2Object = (key: string, stored: StoredObject): R2Object => ({
  key,
  version: "1",
  size: stored.bytes.byteLength,
  etag: "test-etag",
  httpEtag: '"test-etag"',
  checksums: makeR2Checksums(),
  uploaded: new Date(0),
  httpMetadata: { contentType: stored.contentType },
  storageClass: "Standard",
  writeHttpMetadata: (headers: Headers) => {
    headers.set("content-type", stored.contentType);
  },
});

const makeR2Body = (key: string, stored: StoredObject): R2ObjectBody => {
  const bytes = stored.bytes;
  const base = makeR2Object(key, stored);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return {
    ...base,
    writeHttpMetadata: () => {},
    body: stream,
    bodyUsed: false,
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
    bytes: async () => new Uint8Array(bytes),
    text: async () => decoder.decode(bytes),
    async json<T>(): Promise<T> {
      throw new Error(`json() is not used in worker tests (${key})`);
    },
    blob: async () => new Blob([new Uint8Array(bytes)]),
  };
};

const makeBucket = (initialEntries: Readonly<Record<string, AssetEntry>>): R2Bucket => {
  const entries = new Map<string, StoredObject>();
  for (const [key, entry] of Object.entries(initialEntries)) {
    entries.set(key, { bytes: toBytes(entry.body), contentType: entry.contentType });
  }

  const readPutBody = async (
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
  ): Promise<Uint8Array> => {
    if (value === null) {
      return new Uint8Array();
    }
    if (Predicate.isString(value)) {
      return encoder.encode(value);
    }
    if (value instanceof Uint8Array) {
      return new Uint8Array(value);
    }
    if (value instanceof ArrayBuffer) {
      return new Uint8Array(value);
    }
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (value instanceof Blob) {
      return new Uint8Array(await value.arrayBuffer());
    }
    throw new Error("Unsupported R2 put body in tests");
  };

  return {
    head: async (key: string) => {
      const stored = entries.get(key);
      return stored === undefined ? null : makeR2Object(key, stored);
    },
    get: async (key: string) => {
      const stored = entries.get(key);
      return stored === undefined ? null : makeR2Body(key, stored);
    },
    put: async (
      key: string,
      value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
      options?: R2PutOptions,
    ) => {
      const bytes = await readPutBody(value);
      const httpMetadata = options?.httpMetadata;
      const contentType =
        httpMetadata instanceof Headers
          ? (httpMetadata.get("content-type") ?? "application/octet-stream")
          : (httpMetadata?.contentType ?? "application/octet-stream");
      const stored = { bytes, contentType };
      entries.set(key, stored);
      return makeR2Object(key, stored);
    },
    createMultipartUpload: async () => {
      throw new Error("createMultipartUpload() is not used in worker tests");
    },
    resumeMultipartUpload: () => {
      throw new Error("resumeMultipartUpload() is not used in worker tests");
    },
    delete: async (keys: string | string[]) => {
      if (Predicate.isString(keys)) {
        entries.delete(keys);
        return;
      }
      for (const key of keys) {
        entries.delete(key);
      }
    },
    list: async (options?: R2ListOptions) => {
      const prefix = options?.prefix ?? "";
      const objects: R2Object[] = [];
      for (const [key, stored] of entries) {
        if (key.startsWith(prefix)) {
          objects.push(makeR2Object(key, stored));
        }
      }
      return { objects, delimitedPrefixes: [], truncated: false };
    },
  };
};

type SqlBindValue = string | number | bigint | Uint8Array | null;

interface MockStatement {
  readonly bind: (...values: ReadonlyArray<SqlBindValue>) => MockStatement;
  readonly first: <T>() => Promise<T | null>;
  readonly all: <T>() => Promise<D1Result<T>>;
  readonly run: <T>() => Promise<D1Result<T>>;
}

const makeMeta = (changes: number, lastRowId: number): D1Result["meta"] => ({
  duration: 0,
  size_after: 0,
  rows_read: 0,
  rows_written: changes,
  last_row_id: lastRowId,
  changed_db: changes > 0,
  changes,
});

const makeDatabase = (): D1Database => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migrationSql);

  const makeStatement = (sql: string, bound: ReadonlyArray<SqlBindValue>): MockStatement => ({
    bind: (...values: ReadonlyArray<SqlBindValue>) => makeStatement(sql, values),
    first: async <T>(): Promise<T | null> => {
      const statement = sqlite.prepare(sql);
      const row = statement.get(...bound);
      // SAFETY: node:sqlite returns the selected row object; the D1 adapters decode it with Effect Schema.
      return (row ?? null) as T | null;
    },
    all: async <T>(): Promise<D1Result<T>> => {
      const rows = sqlite.prepare(sql).all(...bound);
      // SAFETY: selected rows are decoded by the D1 adapters with their Effect Schema.
      const results = rows as T[];
      return { success: true, results, meta: makeMeta(0, 0) };
    },
    run: async <T>(): Promise<D1Result<T>> => {
      const info = sqlite.prepare(sql).run(...bound);
      const changes = Number(info.changes);
      const lastRowId = Number(info.lastInsertRowid);
      return { success: true, results: [], meta: makeMeta(changes, lastRowId) };
    },
  });

  const database = {
    prepare: (query: string) => makeStatement(query, []),
    exec: async (query: string) => {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  };
  // SAFETY: this credential-free test double implements the D1 methods used by the Cloudflare adapters.
  return database as D1Database;
};

const makeEnv = (entries: Readonly<Record<string, AssetEntry>> = {}): ForgeWorkerEnv => ({
  ASSETS: makeBucket(entries),
  DB: makeDatabase(),
});

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const jsonRequest = (url: string, method: string, body: Schema.Json): Request =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: encodeJson(body),
  });

describe("Forge cloud worker", () => {
  it("reports healthy on GET /health through the shared routes", async () => {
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

  it("rejects malformed site ids before touching R2", async () => {
    const env = makeEnv({
      "sites/bad..site/index.html": {
        body: "<html>should not be served</html>",
        contentType: "text/html; charset=utf-8",
      },
    });

    const response = await handleFetch(new Request("https://forge.test/s/bad..site/"), env);
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("should not be served");
  });

  it.effect("rejects migrations touching shared internal tables with SchemaMigrationError", () =>
    Effect.gen(function* () {
      const layer = dbCartridges
        .makeD1SchemaLayer(makeDatabase())
        .pipe(Layer.provide(DbEventsInMemoryLayer));
      const schema = yield* SchemaService.pipe(Effect.provide(layer));
      for (const sql of ["DROP TABLE _forge_jobs", "DELETE FROM documents"]) {
        const error = yield* Effect.flip(
          schema.applyMigrations(
            SiteId.make("demo"),
            [{ id: "0001_protected", sql }],
            "deploy-protected",
          ),
        );
        expect(error).toBeInstanceOf(SchemaMigrationError);
        expect(error).toMatchObject({ message: expect.stringContaining("protected table") });
      }
    }),
  );

  it("serves the shared directory and OpenAPI routes", async () => {
    const env = makeEnv();
    const directory = await handleFetch(new Request("https://forge.test/directory"), env);
    expect(directory.status).toBe(200);
    expect(directory.headers.get("content-type")).toContain("text/html");

    const openapi = await handleFetch(new Request("https://forge.test/openapi.json"), env);
    expect(openapi.status).toBe(200);
    expect(openapi.headers.get("content-type")).toContain("application/json");
    expect(await openapi.text()).toContain("openapi");
  });

  it("creates and lists documents through the shared routes and D1 adapter", async () => {
    const env = makeEnv();

    const create = await handleFetch(
      jsonRequest("https://forge.test/api/db/posts", "POST", {
        siteId: "demo",
        data: { title: "Hello D1" },
      }),
      env,
    );
    expect(create.status).toBe(201);
    const created = Schema.decodeUnknownSync(DbCreateResponseSchema)(await create.json());
    expect(created.document.data).toEqual({ title: "Hello D1" });
    expect(created.document.version).toBe(1);

    const list = await handleFetch(new Request("https://forge.test/api/db/posts?siteId=demo"), env);
    expect(list.status).toBe(200);
    const listed = Schema.decodeUnknownSync(DbListResponseSchema)(await list.json());
    expect(listed.documents).toHaveLength(1);
    expect(listed.documents[0]?.id).toBe(created.document.id);
    expect(listed.documents[0]?.data).toEqual({ title: "Hello D1" });
  });

  it("stores uploaded bytes in R2 through the shared routes and R2 adapter", async () => {
    const env = makeEnv();

    const upload = await handleFetch(
      new Request(
        "https://forge.test/api/upload?siteId=demo&path=hello.txt&contentType=text/plain",
        {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: encoder.encode("hello r2"),
        },
      ),
      env,
    );
    expect(upload.status).toBe(201);
    expect(await upload.json()).toEqual({ ok: true, key: "sites/demo/hello.txt" });

    const served = await handleFetch(new Request("https://forge.test/s/demo/hello.txt"), env);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("text/plain");
    expect(await served.text()).toBe("hello r2");
  });

  it("runs handleScheduled cleanly against the D1 jobs layer", async () => {
    const env = makeEnv();
    const createdResponse = await handleFetch(
      jsonRequest("https://forge.test/api/jobs", "POST", {
        siteId: "demo",
        name: "cleanup",
        schedule: "* * * * *",
      }),
      env,
    );
    expect(createdResponse.status).toBe(201);
    const created = Schema.decodeUnknownSync(JobResponseSchema)(await createdResponse.json());

    const controller: ScheduledController = {
      scheduledTime: Date.UTC(2100, 0, 1, 0, 0, 0),
      cron: "* * * * *",
      noRetry: () => {},
    };

    await expect(handleScheduled(controller, env)).resolves.toBeUndefined();
    expect(worker.scheduled).toBe(handleScheduled);

    const listResponse = await handleFetch(
      new Request("https://forge.test/api/jobs?siteId=demo"),
      env,
    );
    expect(listResponse.status).toBe(200);
    const listed = Schema.decodeUnknownSync(JobListResponseSchema)(await listResponse.json());
    expect(listed.jobs).toHaveLength(1);
    expect(listed.jobs[0]?.id).toBe(created.job.id);
    expect(listed.jobs[0]?.lastStatus).toBe("error");
    expect(listed.jobs[0]?.runCount).toBe(1);
  });
});
