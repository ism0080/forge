import { describe, expect, it } from "vitest";
import {
  APP_CONFIG,
  CreateNoteInputSchema,
  NoteId,
  NoteResponseSchema,
  NotesListResponseSchema,
} from "@app/core";
import type { Note } from "@app/core";
import { Predicate, Schema } from "effect";
import { handleMcpHttpRequest } from "../src/http.js";
import type { AppMcpFetch, AppMcpHttpOptions } from "../src/http.js";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const InitializeRpcResponseSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Finite,
  result: Schema.Struct({
    protocolVersion: Schema.String,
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
    tools: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        description: Schema.optional(Schema.String),
      }),
    ),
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

const postMcpJsonRpc = (body: Schema.Json, options: AppMcpHttpOptions): Promise<Response> =>
  handleMcpHttpRequest(
    new Request("http://app.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: encodeJson(body),
    }),
    options,
  );

const makeNotesAppFetch = (): AppMcpFetch => {
  const notes: Array<Note> = [];
  return async (url, request) => {
    const parsedUrl = new URL(url);
    if (request.method === "GET" && parsedUrl.pathname === "/api/notes") {
      return Response.json({ notes });
    }
    if (request.method === "POST" && parsedUrl.pathname === "/api/notes") {
      if (request.body === undefined) {
        return new Response("missing body", { status: 400 });
      }
      const bodyText = Predicate.isString(request.body)
        ? request.body
        : new TextDecoder().decode(request.body);
      const input = Schema.decodeSync(Schema.fromJsonString(CreateNoteInputSchema))(bodyText);
      const created = notes.length + 1;
      const timestamp = "2026-01-01T00:00:00.000Z";
      const note: Note = {
        id: NoteId.make(`note-${created}`),
        title: input.title,
        body: input.body ?? "",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      notes.push(note);
      return Response.json({ note }, { status: 201 });
    }
    return new Response("not found", { status: 404 });
  };
};

describe("App MCP Streamable HTTP handler", () => {
  it("handles initialize, tools/list, tools/call, and rejects GET with 405", async () => {
    const options: AppMcpHttpOptions = {
      baseUrl: "http://app.test",
      fetch: makeNotesAppFetch(),
    };

    const initialize = await postMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "test-client", version: "1.0.0" },
        },
      },
      options,
    );
    expect(initialize.status).toBe(200);
    expect(initialize.headers.get("content-type")).toContain("application/json");
    expect(initialize.headers.get("mcp-session-id")).toBeNull();
    const initialized = Schema.decodeUnknownSync(InitializeRpcResponseSchema)(
      await initialize.json(),
    );
    expect(initialized.id).toBe(1);
    expect(initialized.result.serverInfo).toEqual({
      name: APP_CONFIG.slug,
      version: "0.1.0",
    });

    const listed = await postMcpJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      options,
    );
    expect(listed.status).toBe(200);
    expect(listed.headers.get("mcp-session-id")).toBeNull();
    const tools = Schema.decodeUnknownSync(ToolsListRpcResponseSchema)(await listed.json());
    expect(tools.id).toBe(2);
    const toolNames = tools.result.tools.map((tool) => tool.name);
    expect(toolNames).toContain("notes.create");
    expect(toolNames).toContain("notes.list");

    const created = await postMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "notes.create",
          arguments: { payload: { title: "Hello", body: "World" } },
        },
      },
      options,
    );
    expect(created.status).toBe(200);
    expect(created.headers.get("mcp-session-id")).toBeNull();
    const createResult = Schema.decodeUnknownSync(CreateNoteRpcResponseSchema)(
      await created.json(),
    );
    expect(createResult.result.isError).not.toBe(true);
    expect(createResult.result.structuredContent.note.title).toBe("Hello");
    expect(createResult.result.structuredContent.note.body).toBe("World");

    const listedNotes = await postMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "notes.list", arguments: {} },
      },
      options,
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

    const get = await handleMcpHttpRequest(
      new Request("http://app.test/mcp", {
        method: "GET",
        headers: { accept: "text/event-stream" },
      }),
      options,
    );
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toContain("POST");
    expect(get.headers.get("content-type")).toBe("application/json");
  });

  it("returns 202 for notifications and supports stateless DELETE", async () => {
    const options: AppMcpHttpOptions = {
      baseUrl: "http://app.test",
      fetch: makeNotesAppFetch(),
    };

    const notification = await postMcpJsonRpc(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      options,
    );
    expect(notification.status).toBe(202);
    expect(notification.headers.get("mcp-session-id")).toBeNull();

    const deleted = await handleMcpHttpRequest(
      new Request("http://app.test/mcp", { method: "DELETE" }),
      options,
    );
    expect(deleted.status).toBe(200);
    expect(deleted.headers.get("mcp-session-id")).toBeNull();
    expect(await deleted.text()).toBe("");
  });

  it("rejects oversized POST bodies with 413", async () => {
    const response = await handleMcpHttpRequest(
      new Request("http://app.test/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "content-length": String(5 * 1024 * 1024),
        },
        body: encodeJson({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "oversized-client", version: "1.0.0" },
          },
        }),
      }),
      { baseUrl: "http://app.test", fetch: makeNotesAppFetch() },
    );
    expect(response.status).toBe(413);
  });

  it("requires the MCP Accept header on POST", async () => {
    const response = await handleMcpHttpRequest(
      new Request("http://app.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: encodeJson({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
      { baseUrl: "http://app.test", fetch: makeNotesAppFetch() },
    );
    expect(response.status).toBe(406);
  });
});
