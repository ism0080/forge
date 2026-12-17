import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ConfigProvider, Effect, Layer, Schema } from "effect";
import { DeleteNoteResponseSchema, NoteResponseSchema, NotesListResponseSchema } from "@app/core";
import { HttpPlatform } from "effect/http";
import * as Etag from "effect/http/Etag";
import * as HttpRouter from "effect/http/HttpRouter";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AuthConfigService,
  AuthMiddleware,
  CorsMiddleware,
  REQUEST_ID_HEADER,
  RequestIdMiddleware,
  SESSION_COOKIE_NAME,
  createSessionToken,
  routes,
} from "@app/runtime";
import { mcpRouterLayer } from "@app/mcp/http";
import { SqliteNotesRepositoryLayer } from "../src/cartridges/db/index.js";
import { staticFilesLayer } from "../src/cartridges/http/static.js";

interface ServerOptions {
  readonly apiToken?: string;
  readonly sessionSecret?: string;
  readonly setupStatic?: (root: string) => string;
}

const configLayer = (values: Readonly<Record<string, string>>) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown(values));

const makeAppLayer = (root: string, options: ServerOptions = {}) => {
  const config = configLayer({
    DATABASE_PATH: join(root, "app.db"),
    API_TOKEN: options.apiToken ?? "",
    SESSION_SECRET: options.sessionSecret ?? "",
  });
  const base = Layer.mergeAll(NodeServices.layer, config);
  const platform = Layer.mergeAll(HttpPlatform.layer, Etag.layerWeak).pipe(Layer.provide(base));
  const infra = Layer.mergeAll(base, platform);
  const services = Layer.mergeAll(AuthConfigService.layer, SqliteNotesRepositoryLayer).pipe(
    Layer.provide(infra),
  );
  const staticLayer =
    options.setupStatic === undefined ? Layer.empty : staticFilesLayer(options.setupStatic(root));
  const app = Layer.mergeAll(
    routes,
    staticLayer,
    mcpRouterLayer,
    RequestIdMiddleware,
    CorsMiddleware,
    AuthMiddleware,
  );
  return app.pipe(Layer.provideMerge(Layer.mergeAll(services, infra)));
};

type Handler = (request: Request) => Promise<Response>;

const withServer = <A>(options: ServerOptions, f: (handler: Handler) => Promise<A>): Promise<A> => {
  const root = mkdtempSync(join(tmpdir(), "app-http-"));
  const { handler, dispose } = HttpRouter.toWebHandler(makeAppLayer(root, options), {
    disableLogger: true,
  });
  return f(handler).finally(() =>
    dispose().then(() => rmSync(root, { recursive: true, force: true })),
  );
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
  jsonRequest("http://app.test/mcp", "POST", body, {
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
    clientInfo: { name: "server-test-client", version: "1.0.0" },
  },
} satisfies Schema.Json;

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe("HTTP contract", () => {
  it("generates and echoes x-request-id headers", () =>
    withServer({}, async (handler) => {
      const generated = await handler(new Request("http://app.test/health"));
      const generatedId = generated.headers.get(REQUEST_ID_HEADER);
      expect(generatedId).toMatch(UUID_V4_PATTERN);

      const echoed = await handler(
        new Request("http://app.test/health", {
          headers: { [REQUEST_ID_HEADER]: "client-req_123.abc" },
        }),
      );
      expect(echoed.headers.get(REQUEST_ID_HEADER)).toBe("client-req_123.abc");

      const invalid = await handler(
        new Request("http://app.test/health", {
          headers: { [REQUEST_ID_HEADER]: "invalid request id" },
        }),
      );
      const invalidId = invalid.headers.get(REQUEST_ID_HEADER);
      expect(invalidId).toMatch(UUID_V4_PATTERN);
      expect(invalidId).not.toBe("invalid request id");

      const oversizedValue = "a".repeat(129);
      const oversized = await handler(
        new Request("http://app.test/health", {
          headers: { [REQUEST_ID_HEADER]: oversizedValue },
        }),
      );
      expect(oversized.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
    }));

  it("includes x-request-id on middleware-generated error responses", () =>
    withServer({ apiToken: "secret-token" }, async (handler) => {
      const unauthorized = await handler(new Request("http://app.test/api/notes"));
      expect(unauthorized.status).toBe(401);
      expect(unauthorized.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
    }));

  it("reports health", () =>
    withServer({}, async (handler) => {
      const response = await handler(new Request("http://app.test/health"));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(await response.text()).toBe('{"healthy":true}');
    }));

  it("serves the OpenAPI document", () =>
    withServer({}, async (handler) => {
      const response = await handler(new Request("http://app.test/openapi.json"));
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).toContain("App Template");
      expect(text).toContain("/api/notes");
    }));

  it("supports notes CRUD and returns 404 for missing notes", () =>
    withServer({}, async (handler) => {
      const create = await handler(
        jsonRequest("http://app.test/api/notes", "POST", {
          title: "First note",
          body: "Hello",
        }),
      );
      expect(create.status).toBe(201);
      const created = Schema.decodeUnknownSync(NoteResponseSchema)(await create.json());
      expect(created.note.title).toBe("First note");
      expect(created.note.body).toBe("Hello");
      expect(created.note.createdAt).toBe(created.note.updatedAt);

      const list = await handler(new Request("http://app.test/api/notes"));
      expect(list.status).toBe(200);
      const listed = Schema.decodeUnknownSync(NotesListResponseSchema)(await list.json());
      expect(listed.notes).toHaveLength(1);
      expect(listed.notes[0]?.id).toBe(created.note.id);

      const get = await handler(new Request(`http://app.test/api/notes/${created.note.id}`));
      expect(get.status).toBe(200);
      const found = Schema.decodeUnknownSync(NoteResponseSchema)(await get.json());
      expect(found.note.id).toBe(created.note.id);

      const update = await handler(
        jsonRequest(`http://app.test/api/notes/${created.note.id}`, "PATCH", {
          title: "Edited",
        }),
      );
      expect(update.status).toBe(200);
      const updated = Schema.decodeUnknownSync(NoteResponseSchema)(await update.json());
      expect(updated.note.title).toBe("Edited");
      expect(updated.note.body).toBe("Hello");

      const remove = await handler(
        new Request(`http://app.test/api/notes/${created.note.id}`, { method: "DELETE" }),
      );
      expect(remove.status).toBe(200);
      const deleted = Schema.decodeUnknownSync(DeleteNoteResponseSchema)(await remove.json());
      expect(deleted.ok).toBe(true);

      const missing = await handler(new Request("http://app.test/api/notes/missing"));
      expect(missing.status).toBe(404);

      const missingUpdate = await handler(
        jsonRequest("http://app.test/api/notes/missing", "PATCH", { title: "Nope" }),
      );
      expect(missingUpdate.status).toBe(404);

      const missingDelete = await handler(
        new Request("http://app.test/api/notes/missing", { method: "DELETE" }),
      );
      expect(missingDelete.status).toBe(404);
    }));

  it("rejects invalid create payloads", () =>
    withServer({}, async (handler) => {
      const response = await handler(
        jsonRequest("http://app.test/api/notes", "POST", { title: "" }),
      );
      expect(response.status).toBe(400);
    }));

  it("leaves /api open when API_TOKEN is unset", () =>
    withServer({}, async (handler) => {
      const response = await handler(new Request("http://app.test/api/notes"));
      expect(response.status).toBe(200);
    }));

  it("enforces the bearer token on /api/* when API_TOKEN is set", () =>
    withServer({ apiToken: "secret-token" }, async (handler) => {
      const missing = await handler(new Request("http://app.test/api/notes"));
      expect(missing.status).toBe(401);
      expect(await missing.json()).toEqual({
        error: "unauthorized",
        message: "Unauthorized",
      });

      const wrong = await handler(
        new Request("http://app.test/api/notes", {
          headers: { authorization: "Bearer wrong-token" },
        }),
      );
      expect(wrong.status).toBe(401);

      const valid = await handler(
        new Request("http://app.test/api/notes", {
          headers: { authorization: "Bearer secret-token" },
        }),
      );
      expect(valid.status).toBe(200);

      const health = await handler(new Request("http://app.test/health"));
      expect(health.status).toBe(200);

      const openapi = await handler(new Request("http://app.test/openapi.json"));
      expect(openapi.status).toBe(200);
    }));

  it("allows CORS preflight OPTIONS on /api/* when API_TOKEN is set", () =>
    withServer({ apiToken: "secret-token" }, async (handler) => {
      const response = await handler(
        new Request("http://app.test/api/notes", {
          method: "OPTIONS",
          headers: {
            origin: "http://localhost:5173",
            "access-control-request-method": "GET",
            "access-control-request-headers": "authorization",
          },
        }),
      );
      expect(response.status).not.toBe(401);
      expect(response.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
    }));

  it("serves stateless MCP over POST /mcp against SQLite", () =>
    withServer({}, async (handler) => {
      const initialize = await handler(mcpRequest(initializeRpc));
      expect(initialize.status).toBe(200);
      const initialized = Schema.decodeUnknownSync(InitializeRpcResponseSchema)(
        await initialize.json(),
      );
      expect(initialized.id).toBe(1);
      expect(initialized.result.serverInfo.name).toBe("app-template");

      const listed = await handler(
        mcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
      );
      expect(listed.status).toBe(200);
      const tools = Schema.decodeUnknownSync(ToolsListRpcResponseSchema)(await listed.json());
      const toolNames = tools.result.tools.map((tool) => tool.name);
      expect(toolNames).toContain("notes.create");
      expect(toolNames).toContain("notes.list");

      const created = await handler(
        mcpRequest({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "notes.create",
            arguments: { payload: { title: "MCP note", body: "From tools/call" } },
          },
        }),
      );
      expect(created.status).toBe(200);
      const createResult = Schema.decodeUnknownSync(CreateNoteRpcResponseSchema)(
        await created.json(),
      );
      expect(createResult.result.isError).not.toBe(true);
      expect(createResult.result.structuredContent.note.title).toBe("MCP note");
      expect(createResult.result.structuredContent.note.body).toBe("From tools/call");

      const listedNotes = await handler(
        mcpRequest({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "notes.list", arguments: {} },
        }),
      );
      expect(listedNotes.status).toBe(200);
      const listResult = Schema.decodeUnknownSync(ListNotesRpcResponseSchema)(
        await listedNotes.json(),
      );
      expect(listResult.result.isError).not.toBe(true);
      expect(listResult.result.structuredContent.notes).toHaveLength(1);
      expect(listResult.result.structuredContent.notes[0]?.id).toBe(
        createResult.result.structuredContent.note.id,
      );

      const apiNotes = await handler(new Request("http://app.test/api/notes"));
      expect(apiNotes.status).toBe(200);
      const notes = Schema.decodeUnknownSync(NotesListResponseSchema)(await apiNotes.json());
      expect(notes.notes.map((note) => note.id)).toEqual([
        createResult.result.structuredContent.note.id,
      ]);
    }));

  it("enforces API_TOKEN on /mcp and forwards it to in-process API calls", () =>
    withServer({ apiToken: "secret-token" }, async (handler) => {
      const missing = await handler(mcpRequest(initializeRpc));
      expect(missing.status).toBe(401);
      expect(await missing.json()).toEqual({
        error: "unauthorized",
        message: "Unauthorized",
      });

      const wrong = await handler(
        mcpRequest(initializeRpc, { authorization: "Bearer wrong-token" }),
      );
      expect(wrong.status).toBe(401);

      const valid = await handler(
        mcpRequest(initializeRpc, { authorization: "Bearer secret-token" }),
      );
      expect(valid.status).toBe(200);

      const created = await handler(
        mcpRequest(
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: {
              name: "notes.create",
              arguments: { payload: { title: "Authorized note" } },
            },
          },
          { authorization: "Bearer secret-token" },
        ),
      );
      expect(created.status).toBe(200);
      const createResult = Schema.decodeUnknownSync(CreateNoteRpcResponseSchema)(
        await created.json(),
      );
      expect(createResult.result.isError).not.toBe(true);
      expect(createResult.result.structuredContent.note.body).toBe("");

      const getMcp = await handler(
        new Request("http://app.test/mcp", {
          headers: { accept: "text/event-stream", authorization: "Bearer secret-token" },
        }),
      );
      expect(getMcp.status).toBe(405);
    }));

  it("forwards session cookie auth from /mcp to in-process tool calls", () =>
    withServer({ sessionSecret: "mcp-session-secret" }, async (handler) => {
      const token = await Effect.runPromise(
        createSessionToken({ id: "mcp-user", email: "mcp@example.com" }, "mcp-session-secret"),
      );
      const cookieHeaders = { cookie: `${SESSION_COOKIE_NAME}=${token}` };

      const missing = await handler(mcpRequest(initializeRpc));
      expect(missing.status).toBe(401);

      const initialize = await handler(mcpRequest(initializeRpc, cookieHeaders));
      expect(initialize.status).toBe(200);

      const listed = await handler(
        mcpRequest(
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "notes.list", arguments: {} },
          },
          cookieHeaders,
        ),
      );
      expect(listed.status).toBe(200);
      const result = Schema.decodeUnknownSync(ListNotesRpcResponseSchema)(await listed.json());
      expect(result.result.isError).not.toBe(true);
      expect(result.result.structuredContent.notes).toEqual([]);
    }));

  it("allows CORS preflight OPTIONS on /mcp when API_TOKEN is set", () =>
    withServer({ apiToken: "secret-token" }, async (handler) => {
      const response = await handler(
        new Request("http://app.test/mcp", {
          method: "OPTIONS",
          headers: {
            origin: "http://localhost:5173",
            "access-control-request-method": "POST",
            "access-control-request-headers": "accept,authorization,content-type",
          },
        }),
      );
      expect(response.status).not.toBe(401);
      expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    }));

  it("serves static assets with SPA fallback at /", () =>
    withServer(
      {
        apiToken: "secret-token",
        setupStatic: (root) => {
          const publicDir = join(root, "public");
          mkdirSync(join(publicDir, "assets"), { recursive: true });
          writeFileSync(join(publicDir, "index.html"), "<html>app shell</html>");
          writeFileSync(join(publicDir, "assets", "app.js"), "console.log('hi')");
          return publicDir;
        },
      },
      async (handler) => {
        const index = await handler(new Request("http://app.test/"));
        expect(index.status).toBe(200);
        expect(index.headers.get("content-type")).toBe("text/html; charset=utf-8");
        expect(await index.text()).toBe("<html>app shell</html>");

        const asset = await handler(new Request("http://app.test/assets/app.js"));
        expect(asset.status).toBe(200);
        expect(asset.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
        expect(await asset.text()).toBe("console.log('hi')");

        const spaRoute = await handler(new Request("http://app.test/dashboard/settings"));
        expect(spaRoute.status).toBe(200);
        expect(await spaRoute.text()).toBe("<html>app shell</html>");

        const missingAsset = await handler(new Request("http://app.test/assets/missing.js"));
        expect(missingAsset.status).toBe(404);

        const unknownApi = await handler(
          new Request("http://app.test/api/unknown", {
            headers: { authorization: "Bearer secret-token" },
          }),
        );
        expect(unknownApi.status).toBe(404);
        expect(await unknownApi.text()).not.toContain("app shell");

        const health = await handler(new Request("http://app.test/health"));
        expect(health.status).toBe(200);
        expect(await health.text()).toBe('{"healthy":true}');

        const rootHead = await handler(new Request("http://app.test/", { method: "HEAD" }));
        expect(rootHead.status).toBe(200);
        expect(rootHead.headers.get("content-type")).toBe("text/html; charset=utf-8");
        expect(await rootHead.text()).toBe("");

        const indexHead = await handler(
          new Request("http://app.test/index.html", { method: "HEAD" }),
        );
        expect(indexHead.status).toBe(200);
        expect(indexHead.headers.get("content-type")).toBe("text/html; charset=utf-8");
        expect(await indexHead.text()).toBe("");
      },
    ));
});
