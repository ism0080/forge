import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Api } from "@app/core/api";
import { projectMcpTools } from "@app/core/capabilities";
import type { McpToolDefinition } from "@app/core/capabilities";
import { Schema } from "effect";
import type { Mutable } from "effect/Types";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { createForgeMcpServer } from "../src/index.js";
import type { ForgeMcpServerOptions } from "../src/index.js";

const fetchMock = vi.fn();

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

interface ConnectOptions {
  readonly token?: string;
  readonly tools?: ReadonlyArray<McpToolDefinition>;
}

const connectClient = async ({ token, tools }: ConnectOptions = {}) => {
  const serverOptions: Mutable<ForgeMcpServerOptions> = {
    baseUrl: "https://app.test",
  };
  if (token !== undefined) {
    serverOptions.token = token;
  }
  if (tools !== undefined) {
    serverOptions.tools = tools;
  }
  const server = createForgeMcpServer(serverOptions);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return { client, server };
};

const CustomApi = HttpApi.make("custom").add(
  HttpApiGroup.make("server.custom").add(
    HttpApiEndpoint.get("custom.echo", "/api/custom/:id", {
      params: Schema.Struct({ id: Schema.String }),
      query: Schema.Struct({
        tag: Schema.optional(Schema.String),
      }),
      success: Schema.Struct({
        id: Schema.String,
        tag: Schema.optional(Schema.String),
      }),
    }),
  ),
);

const note = {
  id: "note-1",
  title: "Hello",
  body: "World",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("forge MCP server", () => {
  it("registers every projected tool", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const { client, server } = await connectClient();
    const result = await client.listTools();
    const projected = projectMcpTools(Api);
    expect(result.tools.map((tool) => tool.name)).toEqual(projected.map((tool) => tool.name));
    for (const tool of result.tools) {
      expect(tool.description?.trim().length ?? 0).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
    }
    await client.close();
    await server.close();
  });

  it("dispatches health and notes tools through fetch", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.pathname === "/health") {
        return Response.json({ healthy: true });
      }
      if (request.method === "GET" && url.pathname === "/api/notes") {
        return Response.json({ notes: [note] });
      }
      if (request.method === "GET" && url.pathname === "/api/notes/note-1") {
        return Response.json({ note });
      }
      if (request.method === "POST" && url.pathname === "/api/notes") {
        expect(await request.json()).toEqual({ title: "Hello", body: "World" });
        return Response.json({ note }, { status: 201 });
      }
      if (request.method === "PATCH" && url.pathname === "/api/notes/note-1") {
        expect(await request.json()).toEqual({ title: "Edited" });
        return Response.json({ note: { ...note, title: "Edited" } });
      }
      if (request.method === "DELETE" && url.pathname === "/api/notes/note-1") {
        return Response.json({ ok: true });
      }
      return new Response("not found", { status: 404 });
    });

    const { client, server } = await connectClient();

    const health = await client.callTool({ name: "health.get", arguments: {} });
    expect(health.isError).not.toBe(true);
    expect(health.structuredContent).toEqual({ healthy: true });

    const listed = await client.callTool({ name: "notes.list", arguments: {} });
    expect(listed.isError).not.toBe(true);
    expect(listed.structuredContent).toEqual({ notes: [note] });

    const found = await client.callTool({
      name: "notes.get",
      arguments: { params: { id: "note-1" } },
    });
    expect(found.isError).not.toBe(true);
    expect(found.structuredContent).toEqual({ note });

    const created = await client.callTool({
      name: "notes.create",
      arguments: { payload: { title: "Hello", body: "World" } },
    });
    expect(created.isError).not.toBe(true);
    expect(created.structuredContent).toEqual({ note });

    const updated = await client.callTool({
      name: "notes.update",
      arguments: { params: { id: "note-1" }, payload: { title: "Edited" } },
    });
    expect(updated.isError).not.toBe(true);
    expect(updated.structuredContent).toEqual({ note: { ...note, title: "Edited" } });

    const deleted = await client.callTool({
      name: "notes.delete",
      arguments: { params: { id: "note-1" } },
    });
    expect(deleted.isError).not.toBe(true);
    expect(deleted.structuredContent).toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(6);
    await client.close();
    await server.close();
  });

  it("sends a bearer token when configured", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      expect(request.headers.get("authorization")).toBe("Bearer secret-token");
      return Response.json({ healthy: true });
    });

    const { client, server } = await connectClient({ token: "secret-token" });
    const health = await client.callTool({ name: "health.get", arguments: {} });
    expect(health.isError).not.toBe(true);
    await client.close();
    await server.close();
  });

  it("dispatches a custom HttpApi endpoint without per-endpoint registration", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      expect(request.method).toBe("GET");
      expect(url.pathname).toBe("/api/custom/abc");
      expect(url.searchParams.get("tag")).toBe("blue");
      return Response.json({ id: "abc", tag: "blue" });
    });

    const { client, server } = await connectClient({ tools: projectMcpTools(CustomApi) });
    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toEqual(["custom.echo"]);

    const result = await client.callTool({
      name: "custom.echo",
      arguments: { params: { id: "abc" }, query: { tag: "blue" } },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual({ id: "abc", tag: "blue" });
    await client.close();
    await server.close();
  });

  it("returns a tool error for unknown tools", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const { client, server } = await connectClient();
    const result = await client.callTool({ name: "does.not.exist", arguments: {} });
    expect(result.isError).toBe(true);
    await client.close();
    await server.close();
  });
});
