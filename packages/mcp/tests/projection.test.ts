import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Api } from "@ism0080/forge-core/api";
import { projectMcpTools } from "@ism0080/forge-core/capabilities";
import type { McpToolDefinition } from "@ism0080/forge-core/capabilities";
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

const connectClient = async (tools?: ReadonlyArray<McpToolDefinition>) => {
  const serverOptions: Mutable<ForgeMcpServerOptions> = {
    baseUrl: "https://forge.test",
    siteId: "demo",
  };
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
        siteId: Schema.String,
        tag: Schema.optional(Schema.String),
      }),
      success: Schema.Struct({
        id: Schema.String,
        siteId: Schema.String,
        tag: Schema.optional(Schema.String),
      }),
    }),
  ),
);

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

  it("dispatches db document tools through the SDK client", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      expect(request.method).toBe("GET");
      expect(url.pathname).toBe("/api/db/posts");
      expect(url.searchParams.get("siteId")).toBe("demo");
      return Response.json({ documents: [] });
    });

    const { client, server } = await connectClient();
    const result = await client.callTool({
      name: "db.documents.list",
      arguments: { params: { collection: "posts" }, query: { siteId: "demo" } },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual({ documents: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await client.close();
    await server.close();
  });

  it("dispatches health and sites tools through fetch", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.pathname === "/health") {
        return Response.json({ healthy: true });
      }
      if (url.pathname === "/directory") {
        return new Response("<html>sites</html>", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const { client, server } = await connectClient();
    const health = await client.callTool({ name: "health.get", arguments: {} });
    expect(health.isError).not.toBe(true);
    expect(health.structuredContent).toEqual({ healthy: true });

    const sites = await client.callTool({ name: "sites.list", arguments: {} });
    expect(sites.isError).not.toBe(true);
    expect(sites.structuredContent).toEqual({ result: "<html>sites</html>" });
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
      expect(url.searchParams.get("siteId")).toBe("demo");
      expect(url.searchParams.get("tag")).toBe("blue");
      return Response.json({ id: "abc", siteId: "demo", tag: "blue" });
    });

    const { client, server } = await connectClient(projectMcpTools(CustomApi));
    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toEqual(["custom.echo"]);

    const result = await client.callTool({
      name: "custom.echo",
      arguments: { params: { id: "abc" }, query: { tag: "blue" } },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual({ id: "abc", siteId: "demo", tag: "blue" });
    await client.close();
    await server.close();
  });

  it("encodes base64 upload payloads as raw bytes", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const captured: Array<number> = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      expect(request.method).toBe("POST");
      expect(url.pathname).toBe("/api/upload");
      expect(url.searchParams.get("siteId")).toBe("demo");
      expect(url.searchParams.get("path")).toBe("assets/logo.svg");
      expect(url.searchParams.get("contentType")).toBe("image/svg+xml");
      expect(request.headers.get("content-type")).toBe("application/octet-stream");
      captured.push(...new Uint8Array(await request.arrayBuffer()));
      return Response.json({ ok: true, key: "sites/demo/assets/logo.svg" }, { status: 201 });
    });

    const { client, server } = await connectClient();
    const result = await client.callTool({
      name: "upload.create",
      arguments: {
        query: { path: "assets/logo.svg", contentType: "image/svg+xml" },
        payload: btoa("hello"),
      },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual({ ok: true, key: "sites/demo/assets/logo.svg" });
    expect(captured).toEqual([104, 101, 108, 108, 111]);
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
