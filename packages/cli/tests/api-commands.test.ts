import * as NodeServices from "@effect/platform-node/NodeServices";
import { CliError } from "@app/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { buildCliCommand } from "../src/cli.js";
import { buildProjectedApiCommandsFor } from "../src/commands/api.js";

const fetchMock = vi.fn();

beforeAll(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  fetchMock.mockReset();
});

const subcommandsOf = (command: Command.Command.Any): ReadonlyArray<Command.Command.Any> =>
  command.subcommands.flatMap((group) => group.commands);

const findSubcommand = (command: Command.Command.Any, name: string): Command.Command.Any => {
  const found = subcommandsOf(command).find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`Missing subcommand '${name}'`);
  }
  return found;
};

const runCli = async (args: ReadonlyArray<string>): Promise<void> => {
  const cli = buildCliCommand();
  await Effect.runPromise(
    Command.runWith(cli, { version: "test", renderErrors: false })(args).pipe(
      Effect.provide(NodeServices.layer),
    ),
  );
};

const runCliFailure = async (args: ReadonlyArray<string>): Promise<CliError> => {
  const cli = buildCliCommand();
  return await Effect.runPromise(
    Command.runWith(cli, { version: "test", renderErrors: false })(args).pipe(
      Effect.provide(NodeServices.layer),
      Effect.flip,
      Effect.filterOrFail(
        (error): error is CliError => error instanceof CliError,
        () => new CliError({ message: "Expected CLI command to fail with CliError" }),
      ),
    ),
  );
};

const SyntheticApi = HttpApi.make("synthetic")
  .add(
    HttpApiGroup.make("mcp").add(
      HttpApiEndpoint.get("mcp.echo", "/api/echo/:token", {
        params: Schema.Struct({ token: Schema.String }),
        success: Schema.Struct({ token: Schema.String }),
      }),
    ),
  )
  .add(
    HttpApiGroup.make("a.mcp").add(
      HttpApiEndpoint.get("mcp.alt", "/api/alt", {
        success: Schema.Struct({ ok: Schema.Boolean }),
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

describe("projected API CLI commands", () => {
  it("dynamically generates health, notes, cloud, and mcp subcommands from Api", () => {
    const cli = buildCliCommand();
    const rootNames = subcommandsOf(cli).map((command) => command.name);

    expect(rootNames).toContain("health");
    expect(rootNames).toContain("notes");
    expect(rootNames).toContain("cloud");
    expect(rootNames).toContain("mcp");

    const health = findSubcommand(cli, "health");
    expect(subcommandsOf(health).map((command) => command.name)).toEqual(["get"]);

    const notes = findSubcommand(cli, "notes");
    expect(subcommandsOf(notes).map((command) => command.name)).toEqual([
      "list",
      "get",
      "create",
      "update",
      "delete",
    ]);
  });

  it("executes health get with a bearer token", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      expect(request.method).toBe("GET");
      expect(new URL(request.url).pathname).toBe("/health");
      expect(request.headers.get("authorization")).toBe("Bearer secret-token");
      return Response.json({ healthy: true });
    });

    await runCli(["health", "get", "--base-url", "https://app.test", "--token", "secret-token"]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("executes notes list without an authorization header", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      expect(request.method).toBe("GET");
      expect(new URL(request.url).pathname).toBe("/api/notes");
      expect(request.headers.get("authorization")).toBeNull();
      return Response.json({ notes: [note] });
    });

    await runCli(["notes", "list", "--base-url", "https://app.test"]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("executes notes get and delete with individual path parameter flags", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      expect(new URL(request.url).pathname).toBe("/api/notes/note-1");
      if (request.method === "GET") {
        return Response.json({ note });
      }
      expect(request.method).toBe("DELETE");
      return Response.json({ ok: true });
    });

    await runCli(["notes", "get", "--base-url", "https://app.test", "--id", "note-1"]);
    await runCli(["notes", "delete", "--base-url", "https://app.test", "--id", "note-1"]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("executes notes create and update with JSON payload and params flags", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/api/notes") {
        expect(await request.json()).toEqual({ title: "Hi", body: "Body" });
        expect(request.headers.get("content-type")).toContain("application/json");
        return Response.json({ note }, { status: 201 });
      }
      if (request.method === "PATCH" && url.pathname === "/api/notes/note-1") {
        expect(await request.json()).toEqual({ title: "Edited" });
        return Response.json({ note: { ...note, title: "Edited" } });
      }
      return new Response("not found", { status: 404 });
    });

    await runCli([
      "notes",
      "create",
      "--base-url",
      "https://app.test",
      "--payload",
      '{"title":"Hi","body":"Body"}',
    ]);
    await runCli([
      "notes",
      "update",
      "--base-url",
      "https://app.test",
      "--params",
      '{"id":"note-1"}',
      "--payload",
      '{"title":"Edited"}',
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("passes query parameters as JSON", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      expect(url.pathname).toBe("/api/notes");
      expect(url.searchParams.get("limit")).toBe("5");
      return Response.json({ notes: [] });
    });

    await runCli(["notes", "list", "--base-url", "https://app.test", "--query", '{"limit":5}']);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("namespaces reserved groups and avoids command name collisions", () => {
    const root = Command.make("test").pipe(
      Command.withSubcommands([...buildProjectedApiCommandsFor(SyntheticApi)]),
    );
    const commandNames = subcommandsOf(root).map((command) => command.name);

    expect(commandNames).toEqual(["api-mcp", "api-mcp-2"]);
    expect(subcommandsOf(findSubcommand(root, "api-mcp")).map((command) => command.name)).toEqual([
      "echo",
    ]);
    expect(subcommandsOf(findSubcommand(root, "api-mcp-2")).map((command) => command.name)).toEqual(
      ["alt"],
    );
  });

  it("uses --param-<name> for reserved path parameter names", async () => {
    const root = Command.make("test").pipe(
      Command.withSubcommands([...buildProjectedApiCommandsFor(SyntheticApi)]),
    );
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      expect(new URL(request.url).pathname).toBe("/api/echo/abc");
      return Response.json({ token: "abc" });
    });

    await Effect.runPromise(
      Command.runWith(root, { version: "test", renderErrors: false })([
        "api-mcp",
        "echo",
        "--base-url",
        "https://app.test",
        "--param-token",
        "abc",
      ]).pipe(Effect.provide(NodeServices.layer)),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed and whitespace-only JSON flags with a CliError", async () => {
    fetchMock.mockImplementation(async () => {
      throw new Error("fetch should not be called");
    });

    const malformed = await runCliFailure([
      "notes",
      "create",
      "--base-url",
      "https://app.test",
      "--payload",
      '{"title":',
    ]);
    expect(malformed).toBeInstanceOf(CliError);
    expect(malformed.message).toBe("Invalid --payload JSON");

    const whitespace = await runCliFailure([
      "notes",
      "create",
      "--base-url",
      "https://app.test",
      "--payload",
      "   ",
    ]);
    expect(whitespace).toBeInstanceOf(CliError);
    expect(whitespace.message).toBe("Invalid --payload JSON");

    const emptyParams = await runCliFailure([
      "notes",
      "get",
      "--base-url",
      "https://app.test",
      "--params",
      "",
    ]);
    expect(emptyParams).toBeInstanceOf(CliError);
    expect(emptyParams.message).toBe("Invalid --params JSON object");

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
