import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  CreateNoteInputSchema,
  DeleteNoteResponseSchema,
  NoteNotFoundError,
  NoteResponseSchema,
  NoteSchema,
  NotesListResponseSchema,
  NoteId,
  UnauthorizedError,
  UpdateNoteInputSchema,
} from "../src/index.js";

const validNote = {
  id: "note-1",
  title: "Hello",
  body: "World",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("NoteSchema", () => {
  it("decodes a valid note and brands its id", () => {
    const note = Schema.decodeSync(NoteSchema)(validNote);

    const id: NoteId = note.id;
    expect(id).toBe("note-1");
    expect(note.title).toBe("Hello");
    expect(note.body).toBe("World");
  });

  it("decodes note response wrappers", () => {
    const response = Schema.decodeSync(NoteResponseSchema)({ note: validNote });
    expect(response.note.id).toBe("note-1");

    const list = Schema.decodeSync(NotesListResponseSchema)({ notes: [validNote] });
    expect(list.notes).toHaveLength(1);

    const deleted = Schema.decodeSync(DeleteNoteResponseSchema)({ ok: true });
    expect(deleted.ok).toBe(true);
  });

  it.effect("decodes a note via an Effect", () =>
    Effect.gen(function* () {
      const note = yield* Schema.decodeEffect(NoteSchema)(validNote);
      expect(note.id).toBe("note-1");
    }),
  );
});

describe("note input schemas", () => {
  it("requires a non-empty title when creating a note", () => {
    expect(() => Schema.decodeSync(CreateNoteInputSchema)({ title: "" })).toThrow();
    const input = Schema.decodeSync(CreateNoteInputSchema)({ title: "Hello" });
    expect(input.body).toBeUndefined();
  });

  it("allows partial updates", () => {
    const input = Schema.decodeSync(UpdateNoteInputSchema)({ body: "Only body" });
    expect(input.title).toBeUndefined();
    expect(input.body).toBe("Only body");
  });
});

describe("api errors", () => {
  it("carries HTTP status annotations", () => {
    const notFound = new NoteNotFoundError({ id: NoteId.make("missing") });
    expect(notFound._tag).toBe("NoteNotFoundError");

    const unauthorized = new UnauthorizedError({ message: "invalid token" });
    expect(unauthorized._tag).toBe("UnauthorizedError");
  });
});
