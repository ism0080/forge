/// <reference types="@cloudflare/workers-types" />

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  DeleteNoteResponseSchema,
  NoteResponseSchema,
  NotesListResponseSchema,
  StorageNotFoundError,
} from "@app/core";
import { loadMigrations } from "@app/db";
import { REQUEST_ID_HEADER, StorageService } from "@app/runtime";
import type { AppWorkerEnv } from "../src/index.js";
import { makeR2StorageLayer } from "../src/cartridges/storage.js";
import worker, { handleFetch } from "../src/worker.js";

interface AssetEntry {
  readonly body: string | Uint8Array;
  readonly contentType: string;
}

const decoder = new TextDecoder();

const toBodyText = (body: string | Uint8Array): string =>
  body instanceof Uint8Array ? decoder.decode(body) : body;

const makeAssetsFetcher = (initialEntries: Readonly<Record<string, AssetEntry>>): Fetcher => {
  const entries = new Map<string, AssetEntry>();
  for (const [key, entry] of Object.entries(initialEntries)) {
    entries.set(key, entry);
  }

  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const pathname = new URL(request.url).pathname;
      const key = pathname.replace(/^\/+/u, "");
      const entry = entries.get(key);
      if (entry === undefined) {
        return new Response("Not Found", {
          status: 404,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      return new Response(request.method === "HEAD" ? null : toBodyText(entry.body), {
        status: 200,
        headers: { "content-type": entry.contentType },
      });
    },
    connect: () => {
      throw new Error("connect() is not used in worker tests");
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
  for (const migration of loadMigrations()) {
    sqlite.exec(migration.sql);
  }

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

interface FakeStoredObject {
  readonly body: Uint8Array;
  readonly contentType: string | undefined;
}

const makeR2Bucket = (): R2Bucket => {
  const objects = new Map<string, FakeStoredObject>();
  // SAFETY: this credential-free test double implements the R2Bucket methods used by storage.
  const bucket = Object.assign({} as R2Bucket, {
    put: async (
      key: string,
      value: ArrayBufferView,
      options?: { readonly httpMetadata?: { readonly contentType?: string } },
    ) => {
      const body =
        value instanceof Uint8Array
          ? new Uint8Array(value)
          : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      objects.set(key, { body, contentType: options?.httpMetadata?.contentType });
      return { key };
    },
    get: async (key: string) => {
      const stored = objects.get(key);
      if (stored === undefined) {
        return null;
      }
      return {
        key,
        bytes: async () => stored.body,
      };
    },
    delete: async (keys: string | string[]) => {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const key of keyList) {
        objects.delete(key);
      }
    },
    list: async (options?: R2ListOptions) => {
      const prefix = options?.prefix ?? "";
      const matched = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      return {
        objects: matched.map((key) => ({ key })),
        delimitedPrefixes: [],
        truncated: false,
      };
    },
  });
  return bucket;
};

const makeEnv = (
  entries: Readonly<Record<string, AssetEntry>> = {},
  apiToken?: string,
): AppWorkerEnv => {
  const baseEnv = {
    ASSETS: makeAssetsFetcher(entries),
    DB: makeDatabase(),
    STORAGE: makeR2Bucket(),
  };
  return apiToken === undefined ? baseEnv : { ...baseEnv, API_TOKEN: apiToken };
};

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const jsonRequest = (
  url: string,
  method: string,
  body: Schema.Json,
  headers: Readonly<Record<string, string>> = {},
): Request =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: encodeJson(body),
  });

const mcpRequest = (body: Schema.Json, headers: Readonly<Record<string, string>> = {}): Request =>
  jsonRequest("https://app.test/mcp", "POST", body, {
    accept: "application/json, text/event-stream",
    ...headers,
  });

const InitializeRpcResponseSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Finite,
  result: Schema.Struct({
    serverInfo: Schema.Struct({
      name: Schema.String,
      version: Schema.String,
    }),
  }),
});

const ToolsListRpcResponseSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Finite,
  result: Schema.Struct({
    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
});

const CreateNoteRpcResponseSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Finite,
  result: Schema.Struct({
    isError: Schema.optional(Schema.Boolean),
    structuredContent: NoteResponseSchema,
  }),
});

const ListNotesRpcResponseSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Finite,
  result: Schema.Struct({
    isError: Schema.optional(Schema.Boolean),
    structuredContent: NotesListResponseSchema,
  }),
});

const initializeRpc = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "worker-test-client", version: "1.0.0" },
  },
} satisfies Schema.Json;

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe("Cloud worker", () => {
  it("generates and echoes x-request-id headers", async () => {
    const env = makeEnv();

    const generated = await handleFetch(new Request("https://app.test/health"), env);
    expect(generated.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);

    const echoed = await handleFetch(
      new Request("https://app.test/health", {
        headers: { [REQUEST_ID_HEADER]: "client-req_123.abc" },
      }),
      env,
    );
    expect(echoed.headers.get(REQUEST_ID_HEADER)).toBe("client-req_123.abc");

    const invalid = await handleFetch(
      new Request("https://app.test/health", {
        headers: { [REQUEST_ID_HEADER]: "invalid request id" },
      }),
      env,
    );
    const invalidId = invalid.headers.get(REQUEST_ID_HEADER);
    expect(invalidId).toMatch(UUID_V4_PATTERN);
    expect(invalidId).not.toBe("invalid request id");

    const oversizedValue = "a".repeat(129);
    const oversized = await handleFetch(
      new Request("https://app.test/health", {
        headers: { [REQUEST_ID_HEADER]: oversizedValue },
      }),
      env,
    );
    expect(oversized.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
  });

  it("includes x-request-id on middleware-generated error responses", async () => {
    const env = makeEnv({}, "secret-token");
    const unauthorized = await handleFetch(new Request("https://app.test/api/notes"), env);
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
  });

  it.effect("makeR2StorageLayer stores, reads, lists, and deletes objects", () =>
    Effect.gen(function* () {
      const bucket = makeR2Bucket();
      const layer = makeR2StorageLayer(bucket);

      yield* Effect.gen(function* () {
        const storage = yield* StorageService;
        const body = new TextEncoder().encode("hello r2");

        yield* storage.putObject("sites/demo/index.html", body, "text/html");
        const loaded = yield* storage.getObject("sites/demo/index.html");
        expect(new TextDecoder().decode(loaded)).toBe("hello r2");
        expect(yield* storage.listKeys("sites/demo/")).toEqual(["sites/demo/index.html"]);

        yield* storage.deletePrefix("sites/demo/");
        expect(yield* storage.listKeys("sites/demo/")).toEqual([]);

        const missing = yield* Effect.flip(storage.getObject("sites/demo/index.html"));
        expect(missing).toBeInstanceOf(StorageNotFoundError);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("makeR2StorageLayer normalizes list prefixes to directory semantics", () =>
    Effect.gen(function* () {
      const bucket = makeR2Bucket();
      const layer = makeR2StorageLayer(bucket);

      yield* Effect.gen(function* () {
        const storage = yield* StorageService;
        const body = new TextEncoder().encode("data");

        yield* storage.putObject("foo/a.txt", body);
        yield* storage.putObject("foobar.txt", body);

        expect(yield* storage.listKeys("foo")).toEqual(["foo/a.txt"]);
        expect(yield* storage.listKeys("foo/")).toEqual(["foo/a.txt"]);
        expect(yield* storage.listKeys("")).toEqual(["foo/a.txt", "foobar.txt"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it("reports healthy on GET /health", async () => {
    const response = await worker.fetch(new Request("https://app.test/health"), makeEnv());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).toBe('{"healthy":true}');
  });

  it("serves static assets from env.ASSETS at / with SPA fallback", async () => {
    const env = makeEnv(
      {
        "index.html": {
          body: "<html>app shell</html>",
          contentType: "text/html; charset=utf-8",
        },
        "assets/app.js": {
          body: "console.log('hi')",
          contentType: "application/javascript; charset=utf-8",
        },
      },
      "secret-token",
    );

    const root = await handleFetch(new Request("https://app.test/"), env);
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await root.text()).toBe("<html>app shell</html>");

    const asset = await handleFetch(new Request("https://app.test/assets/app.js"), env);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(await asset.text()).toBe("console.log('hi')");

    const spaRoute = await handleFetch(new Request("https://app.test/dashboard/settings"), env);
    expect(spaRoute.status).toBe(200);
    expect(await spaRoute.text()).toBe("<html>app shell</html>");
  });

  it("returns 404 for missing concrete assets", async () => {
    const env = makeEnv({
      "index.html": {
        body: "<html>app shell</html>",
        contentType: "text/html; charset=utf-8",
      },
    });

    const missing = await handleFetch(new Request("https://app.test/assets/missing.js"), env);
    expect(missing.status).toBe(404);
    expect(await missing.text()).not.toContain("app shell");
  });

  it("rejects malformed and traversal asset paths", async () => {
    const env = makeEnv({
      "index.html": {
        body: "<html>app shell</html>",
        contentType: "text/html; charset=utf-8",
      },
      "secret.txt": {
        body: "secret",
        contentType: "text/plain; charset=utf-8",
      },
    });

    const traversal = await handleFetch(
      new Request("https://app.test/assets/%2e%2e%2fsecret.txt"),
      env,
    );
    expect([400, 404]).toContain(traversal.status);
    expect(await traversal.text()).not.toContain("secret");

    const malformed = await handleFetch(new Request("https://app.test/%zz"), env);
    expect([400, 404]).toContain(malformed.status);
  });

  it("creates, reads, updates, and deletes notes through the shared routes and D1 adapter", async () => {
    const env = makeEnv();

    const create = await handleFetch(
      jsonRequest("https://app.test/api/notes", "POST", {
        title: "Hello D1",
        body: "Body",
      }),
      env,
    );
    expect(create.status).toBe(201);
    const created = Schema.decodeUnknownSync(NoteResponseSchema)(await create.json());
    expect(created.note.title).toBe("Hello D1");
    expect(created.note.body).toBe("Body");

    const list = await handleFetch(new Request("https://app.test/api/notes"), env);
    expect(list.status).toBe(200);
    const listed = Schema.decodeUnknownSync(NotesListResponseSchema)(await list.json());
    expect(listed.notes).toHaveLength(1);
    expect(listed.notes[0]?.id).toBe(created.note.id);

    const get = await handleFetch(
      new Request(`https://app.test/api/notes/${created.note.id}`),
      env,
    );
    expect(get.status).toBe(200);
    const found = Schema.decodeUnknownSync(NoteResponseSchema)(await get.json());
    expect(found.note.id).toBe(created.note.id);

    const update = await handleFetch(
      jsonRequest(`https://app.test/api/notes/${created.note.id}`, "PATCH", {
        title: "Edited D1",
      }),
      env,
    );
    expect(update.status).toBe(200);
    const updated = Schema.decodeUnknownSync(NoteResponseSchema)(await update.json());
    expect(updated.note.title).toBe("Edited D1");
    expect(updated.note.body).toBe("Body");

    const remove = await handleFetch(
      new Request(`https://app.test/api/notes/${created.note.id}`, { method: "DELETE" }),
      env,
    );
    expect(remove.status).toBe(200);
    const deleted = Schema.decodeUnknownSync(DeleteNoteResponseSchema)(await remove.json());
    expect(deleted.ok).toBe(true);

    const missing = await handleFetch(
      new Request(`https://app.test/api/notes/${created.note.id}`),
      env,
    );
    expect(missing.status).toBe(404);
  });

  it("serves stateless MCP over POST /mcp against D1", async () => {
    const env = makeEnv();

    const initialize = await handleFetch(mcpRequest(initializeRpc), env);
    expect(initialize.status).toBe(200);
    expect(initialize.headers.get("mcp-session-id")).toBeNull();
    const initialized = Schema.decodeUnknownSync(InitializeRpcResponseSchema)(
      await initialize.json(),
    );
    expect(initialized.id).toBe(1);
    expect(initialized.result.serverInfo.name).toBe("app-template");

    const listed = await handleFetch(
      mcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
      env,
    );
    expect(listed.status).toBe(200);
    expect(listed.headers.get("mcp-session-id")).toBeNull();
    const tools = Schema.decodeUnknownSync(ToolsListRpcResponseSchema)(await listed.json());
    const toolNames = tools.result.tools.map((tool) => tool.name);
    expect(toolNames).toContain("notes.create");
    expect(toolNames).toContain("notes.list");

    const created = await handleFetch(
      mcpRequest({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "notes.create",
          arguments: { payload: { title: "Worker MCP note", body: "From D1" } },
        },
      }),
      env,
    );
    expect(created.status).toBe(200);
    expect(created.headers.get("mcp-session-id")).toBeNull();
    const createResult = Schema.decodeUnknownSync(CreateNoteRpcResponseSchema)(
      await created.json(),
    );
    expect(createResult.result.isError).not.toBe(true);
    expect(createResult.result.structuredContent.note.title).toBe("Worker MCP note");
    expect(createResult.result.structuredContent.note.body).toBe("From D1");

    const listedNotes = await handleFetch(
      mcpRequest({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "notes.list", arguments: {} },
      }),
      env,
    );
    expect(listedNotes.status).toBe(200);
    expect(listedNotes.headers.get("mcp-session-id")).toBeNull();
    const listResult = Schema.decodeUnknownSync(ListNotesRpcResponseSchema)(
      await listedNotes.json(),
    );
    expect(listResult.result.isError).not.toBe(true);
    expect(listResult.result.structuredContent.notes).toHaveLength(1);
    expect(listResult.result.structuredContent.notes[0]?.id).toBe(
      createResult.result.structuredContent.note.id,
    );

    const getMcp = await handleFetch(
      new Request("https://app.test/mcp", { headers: { accept: "text/event-stream" } }),
      env,
    );
    expect(getMcp.status).toBe(405);
    expect(getMcp.headers.get("allow")).toContain("POST");
    expect(getMcp.headers.get("content-type")).toBe("application/json");

    const notification = await handleFetch(
      mcpRequest({ jsonrpc: "2.0", method: "notifications/initialized" }),
      env,
    );
    expect(notification.status).toBe(202);
    expect(notification.headers.get("mcp-session-id")).toBeNull();

    const deleted = await handleFetch(
      new Request("https://app.test/mcp", { method: "DELETE" }),
      env,
    );
    expect(deleted.status).toBe(200);
    expect(deleted.headers.get("mcp-session-id")).toBeNull();
    expect(await deleted.text()).toBe("");

    const oversized = await handleFetch(
      new Request("https://app.test/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "content-length": String(5 * 1024 * 1024),
        },
        body: encodeJson(initializeRpc),
      }),
      env,
    );
    expect(oversized.status).toBe(413);
  });

  it("allows CORS preflight OPTIONS on /mcp when API_TOKEN is set", async () => {
    const env = makeEnv({}, "secret-token");
    const preflight = await handleFetch(
      new Request("https://app.test/mcp", {
        method: "OPTIONS",
        headers: {
          origin: "http://localhost:5173",
          "access-control-request-method": "POST",
          "access-control-request-headers": "accept,authorization,content-type",
        },
      }),
      env,
    );
    expect(preflight.status).not.toBe(401);
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
    expect(preflight.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
  });

  it("enforces API_TOKEN on /mcp and forwards it to in-process API calls", async () => {
    const env = makeEnv({}, "secret-token");

    const missing = await handleFetch(mcpRequest(initializeRpc), env);
    expect(missing.status).toBe(401);

    const wrong = await handleFetch(
      mcpRequest(initializeRpc, { authorization: "Bearer wrong-token" }),
      env,
    );
    expect(wrong.status).toBe(401);

    const valid = await handleFetch(
      mcpRequest(initializeRpc, { authorization: "Bearer secret-token" }),
      env,
    );
    expect(valid.status).toBe(200);

    const created = await handleFetch(
      mcpRequest(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "notes.create",
            arguments: { payload: { title: "Authorized D1 note" } },
          },
        },
        { authorization: "Bearer secret-token" },
      ),
      env,
    );
    expect(created.status).toBe(200);
    expect(created.headers.get("mcp-session-id")).toBeNull();
    const createResult = Schema.decodeUnknownSync(CreateNoteRpcResponseSchema)(
      await created.json(),
    );
    expect(createResult.result.isError).not.toBe(true);
    expect(createResult.result.structuredContent.note.title).toBe("Authorized D1 note");
  });

  it("enforces API_TOKEN on /api/* but leaves health, OpenAPI, and static routes open", async () => {
    const env = makeEnv(
      {
        "index.html": {
          body: "<html>app shell</html>",
          contentType: "text/html; charset=utf-8",
        },
      },
      "secret-token",
    );

    const missing = await handleFetch(new Request("https://app.test/api/notes"), env);
    expect(missing.status).toBe(401);

    const wrong = await handleFetch(
      new Request("https://app.test/api/notes", {
        headers: { authorization: "Bearer wrong" },
      }),
      env,
    );
    expect(wrong.status).toBe(401);

    const valid = await handleFetch(
      new Request("https://app.test/api/notes", {
        headers: { authorization: "Bearer secret-token" },
      }),
      env,
    );
    expect(valid.status).toBe(200);

    const health = await handleFetch(new Request("https://app.test/health"), env);
    expect(health.status).toBe(200);

    const openapi = await handleFetch(new Request("https://app.test/openapi.json"), env);
    expect(openapi.status).toBe(200);

    const root = await handleFetch(new Request("https://app.test/"), env);
    expect(root.status).toBe(200);
  });
});
