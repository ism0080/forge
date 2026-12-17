/// <reference types="@cloudflare/workers-types" />

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { DeleteNoteResponseSchema, NoteResponseSchema, NotesListResponseSchema } from "@app/core";
import { loadMigrations } from "@app/db";
import type { ForgeWorkerEnv } from "../src/index.js";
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

const makeEnv = (
  entries: Readonly<Record<string, AssetEntry>> = {},
  apiToken?: string,
): ForgeWorkerEnv => {
  const baseEnv = {
    ASSETS: makeAssetsFetcher(entries),
    DB: makeDatabase(),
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

describe("Cloud worker", () => {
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
