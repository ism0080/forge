/// <reference types="@cloudflare/workers-types" />

import {
  DbOperationError,
  NoteId,
  NoteNotFoundError,
  type CreateNoteInput,
  type Note,
  type UpdateNoteInput,
} from "@app/core";
import {
  type Cartridge,
  cartridgeFromLayer,
  DELETE_NOTE_BY_ID_SQL,
  INSERT_NOTE_SQL,
  NoteRowSchema,
  NoteRowsSchema,
  NotesRepository,
  SELECT_ALL_NOTES_SQL,
  SELECT_NOTE_BY_ID_SQL,
  UPDATE_NOTE_SQL,
  generateNoteId,
  toNote,
  type NoteRow,
  type NotesRepositoryApi,
} from "@app/runtime";
import { Clock, Effect, Layer, Schema } from "effect";
import type { AppWorkerEnv } from "../env.js";

const decodeNoteRow = Schema.decodeUnknownEffect(NoteRowSchema);
const decodeNoteRows = Schema.decodeUnknownEffect(NoteRowsSchema);

const runStatement = <A>(
  operation: string,
  run: () => Promise<A>,
): Effect.Effect<A, DbOperationError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new DbOperationError({ operation, cause }),
  });

const toDecodeError =
  (operation: string) =>
  (cause: unknown): DbOperationError =>
    new DbOperationError({ operation, cause });

const currentIsoTimestamp = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  return new Date(now).toISOString();
});

export const makeD1NotesRepository = (db: D1Database): NotesRepositoryApi => {
  const list: Effect.Effect<ReadonlyArray<Note>, DbOperationError> = Effect.gen(function* () {
    const result = yield* runStatement("listNotes", () => db.prepare(SELECT_ALL_NOTES_SQL).all());
    const rows = yield* decodeNoteRows(result.results).pipe(
      Effect.mapError(toDecodeError("listNotes")),
    );
    return rows.map(toNote);
  }).pipe(Effect.withSpan("D1NotesRepository.list"));

  const readRow = (id: NoteId): Effect.Effect<NoteRow | undefined, DbOperationError> =>
    Effect.gen(function* () {
      const raw = yield* runStatement("getNote", () =>
        db.prepare(SELECT_NOTE_BY_ID_SQL).bind(id).first(),
      );
      if (raw === null) {
        return undefined;
      }
      return yield* decodeNoteRow(raw).pipe(Effect.mapError(toDecodeError("getNote")));
    });

  const get = Effect.fn("D1NotesRepository.get")(
    (id: NoteId): Effect.Effect<Note, NoteNotFoundError | DbOperationError> =>
      Effect.gen(function* () {
        const row = yield* readRow(id);
        if (row === undefined) {
          return yield* new NoteNotFoundError({ id });
        }
        return toNote(row);
      }),
  );

  const create = Effect.fn("D1NotesRepository.create")(
    (input: CreateNoteInput): Effect.Effect<Note, DbOperationError> =>
      Effect.gen(function* () {
        const id = yield* generateNoteId;
        const timestamp = yield* currentIsoTimestamp;
        const note: Note = {
          id,
          title: input.title,
          body: input.body ?? "",
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        yield* runStatement("createNote", () =>
          db
            .prepare(INSERT_NOTE_SQL)
            .bind(note.id, note.title, note.body, note.createdAt, note.updatedAt)
            .run(),
        );
        return note;
      }),
  );

  const update = Effect.fn("D1NotesRepository.update")(
    (
      id: NoteId,
      input: UpdateNoteInput,
    ): Effect.Effect<Note, NoteNotFoundError | DbOperationError> =>
      Effect.gen(function* () {
        const updatedAt = yield* currentIsoTimestamp;
        const raw = yield* runStatement("updateNote", () =>
          db
            .prepare(UPDATE_NOTE_SQL)
            .bind(input.title ?? null, input.body ?? null, updatedAt, id)
            .first(),
        );
        if (raw === null) {
          return yield* new NoteNotFoundError({ id });
        }
        const row = yield* decodeNoteRow(raw).pipe(Effect.mapError(toDecodeError("updateNote")));
        return toNote(row);
      }),
  );

  const remove = Effect.fn("D1NotesRepository.delete")(
    (id: NoteId): Effect.Effect<void, NoteNotFoundError | DbOperationError> =>
      Effect.gen(function* () {
        const result = yield* runStatement("deleteNote", () =>
          db.prepare(DELETE_NOTE_BY_ID_SQL).bind(id).run(),
        );
        if (result.meta.changes === 0) {
          return yield* new NoteNotFoundError({ id });
        }
      }),
  );

  return { list, get, create, update, delete: remove };
};

export const d1NotesRepositoryLayer = (db: D1Database): Layer.Layer<NotesRepository> =>
  Layer.sync(NotesRepository, () => makeD1NotesRepository(db));

export const notesCartridge = (env: AppWorkerEnv): Cartridge<NotesRepository> =>
  cartridgeFromLayer("notes", d1NotesRepositoryLayer(env.DB));
