import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteNotFoundError, NoteId } from "@app/core";
import { AppApiError, createClient } from "../src/index.js";

const note = {
  id: "note-1",
  title: "Hello",
  body: "World",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

// Effect memoizes FetchHttpClient.layer per process, so the fetch reference is
// captured on the first createClient call. Stub a single persistent mock and
// swap implementations per test instead of re-stubbing the global.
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

describe("createClient", () => {
  it("constructs the client synchronously", () => {
    const client = createClient({ baseUrl: "https://app.test" });
    expect(client).not.toBeInstanceOf(Promise);
  });

  it("returns health", async () => {
    fetchMock.mockImplementation(async () => Response.json({ healthy: true }));

    const client = createClient({ baseUrl: "https://app.test" });
    const result = await client.health.get();

    expect(result).toEqual({ healthy: true });
    const request = fetchMock.mock.calls[0]?.[0];
    expect(new URL(String(request)).pathname).toBe("/health");
  });

  it("lists and creates notes", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/notes") {
        return Response.json({ notes: [note] });
      }
      if (request.method === "POST" && url.pathname === "/api/notes") {
        expect(await request.json()).toEqual({ title: "Hello", body: "World" });
        return Response.json({ note }, { status: 201 });
      }
      return new Response("not found", { status: 404 });
    });

    const client = createClient({ baseUrl: "https://app.test/" });
    const listed = await client.notes.list();
    expect(listed.notes).toHaveLength(1);
    expect(listed.notes[0]?.id).toBe("note-1");

    const created = await client.notes.create({ title: "Hello", body: "World" });
    expect(created.note).toEqual(note);
  });

  it("gets, updates, and deletes a note", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/notes/note-1") {
        return Response.json({ note });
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

    const client = createClient({ baseUrl: "https://app.test" });
    const found = await client.notes.get("note-1");
    expect(found.note.id).toBe("note-1");

    const updated = await client.notes.update("note-1", { title: "Edited" });
    expect(updated.note.title).toBe("Edited");

    const deleted = await client.notes.delete("note-1");
    expect(deleted.ok).toBe(true);
  });

  it("adds a bearer token when configured", async () => {
    let authorization: string | null = null;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      authorization = request.headers.get("authorization");
      return Response.json({ healthy: true });
    });

    const client = createClient({ baseUrl: "https://app.test", token: "secret-token" });
    await client.health.get();

    expect(authorization).toBe("Bearer secret-token");
  });

  it("supports an injected fetch implementation", async () => {
    let injectedCalls = 0;
    const injectedFetch: typeof globalThis.fetch = async () => {
      injectedCalls += 1;
      return Response.json({ healthy: true });
    };
    const client = createClient({
      baseUrl: "https://app.test",
      fetch: injectedFetch,
    });

    const result = await client.health.get();
    expect(result).toEqual({ healthy: true });
    expect(injectedCalls).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects with an AppApiError carrying the server error code", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json(new NoteNotFoundError({ id: NoteId.make("missing") }), { status: 404 }),
    );

    const client = createClient({ baseUrl: "https://app.test" });
    const error = await client.notes.get("missing").catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(AppApiError);
    if (!(error instanceof AppApiError)) {
      throw new Error("expected AppApiError");
    }
    expect(error.code).toBe("note not found");
  });
});
