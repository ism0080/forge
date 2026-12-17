import { DatabaseSync } from "node:sqlite";
import {
  DbOperationError,
  NoteId,
  NoteNotFoundError,
  type CreateNoteInput,
  type Note,
  type UpdateNoteInput,
} from "@app/core";
import { loadMigrations, type SqlMigration } from "@app/db";
import {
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
import { Config, Clock, Effect, Layer, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const decodeNoteRow = Schema.decodeUnknownSync(NoteRowSchema);
const decodeNoteRows = Schema.decodeUnknownSync(NoteRowsSchema);

const MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS _app_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
)`;
const SELECT_APPLIED_MIGRATIONS_SQL = "SELECT id FROM _app_migrations";
const INSERT_APPLIED_MIGRATION_SQL =
  "INSERT INTO _app_migrations (id, applied_at) VALUES (?, CURRENT_TIMESTAMP)";

const AppliedMigrationRowSchema = Schema.Struct({ id: Schema.String });
const decodeAppliedMigrationRows = Schema.decodeUnknownSync(
  Schema.Array(AppliedMigrationRowSchema),
);

const currentIsoTimestamp = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  return new Date(now).toISOString();
});

const runSync = <A>(operation: string, f: () => A): Effect.Effect<A, DbOperationError> =>
  Effect.try({
    try: f,
    catch: (cause) => new DbOperationError({ operation, cause }),
  });

const configureSqliteDatabase = (db: DatabaseSync): Effect.Effect<void, DbOperationError> =>
  runSync("configureDatabase", () => {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA busy_timeout = 5000");
  });

const applySingleMigration = (
  db: DatabaseSync,
  migration: SqlMigration,
): Effect.Effect<void, DbOperationError> =>
  Effect.gen(function* () {
    yield* runSync("beginMigration", () => db.exec("BEGIN"));
    yield* runSync(`applyMigration:${migration.id}`, () => {
      db.exec(migration.sql);
      db.prepare(INSERT_APPLIED_MIGRATION_SQL).run(migration.id);
    }).pipe(
      Effect.andThen(runSync("commitMigration", () => db.exec("COMMIT"))),
      Effect.tapError(() =>
        runSync("rollbackMigration", () => db.exec("ROLLBACK")).pipe(Effect.ignore),
      ),
    );
  });

const migrateSqliteDatabase = (
  db: DatabaseSync,
  migrations?: ReadonlyArray<SqlMigration>,
): Effect.Effect<void, DbOperationError> =>
  Effect.gen(function* () {
    yield* runSync("ensureMigrationsTable", () => db.exec(MIGRATIONS_TABLE_SQL));
    const appliedIds = yield* runSync("readAppliedMigrations", () => {
      const rows = decodeAppliedMigrationRows(db.prepare(SELECT_APPLIED_MIGRATIONS_SQL).all());
      const ids = new Set<string>();
      for (const row of rows) {
        ids.add(row.id);
      }
      return ids;
    });
    const resolvedMigrations =
      migrations ?? (yield* runSync("loadMigrations", () => loadMigrations()));
    for (const migration of resolvedMigrations) {
      if (appliedIds.has(migration.id)) {
        continue;
      }
      yield* applySingleMigration(db, migration);
      appliedIds.add(migration.id);
    }
  });

export const applyMigrations = (
  db: DatabaseSync,
  migrations?: ReadonlyArray<SqlMigration>,
): void => {
  Effect.runSync(migrateSqliteDatabase(db, migrations));
};

export const openSqliteDatabase = (databasePath: string): DatabaseSync => {
  const db = new DatabaseSync(databasePath);
  Effect.runSync(
    Effect.gen(function* () {
      yield* configureSqliteDatabase(db);
      yield* migrateSqliteDatabase(db);
    }),
  );
  return db;
};

export const makeSqliteNotesRepository = (db: DatabaseSync): NotesRepositoryApi => {
  const list = Effect.fn("SqliteNotesRepository.list")(() =>
    runSync("listNotes", () => {
      const rows = decodeNoteRows(db.prepare(SELECT_ALL_NOTES_SQL).all());
      return rows.map(toNote);
    }),
  );

  const readRow = (id: NoteId): Effect.Effect<NoteRow | undefined, DbOperationError> =>
    runSync("getNote", () => {
      const raw = db.prepare(SELECT_NOTE_BY_ID_SQL).get(id);
      return raw === undefined ? undefined : decodeNoteRow(raw);
    });

  const get = Effect.fn("SqliteNotesRepository.get")(
    (id: NoteId): Effect.Effect<Note, NoteNotFoundError | DbOperationError> =>
      Effect.gen(function* () {
        const row = yield* readRow(id);
        if (row === undefined) {
          return yield* new NoteNotFoundError({ id });
        }
        return toNote(row);
      }),
  );

  const create = Effect.fn("SqliteNotesRepository.create")(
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
        yield* runSync("createNote", () => {
          db.prepare(INSERT_NOTE_SQL).run(
            note.id,
            note.title,
            note.body,
            note.createdAt,
            note.updatedAt,
          );
        });
        return note;
      }),
  );

  const update = Effect.fn("SqliteNotesRepository.update")(
    (
      id: NoteId,
      input: UpdateNoteInput,
    ): Effect.Effect<Note, NoteNotFoundError | DbOperationError> =>
      Effect.gen(function* () {
        const updatedAt = yield* currentIsoTimestamp;
        const raw = yield* runSync("updateNote", () =>
          db.prepare(UPDATE_NOTE_SQL).get(input.title ?? null, input.body ?? null, updatedAt, id),
        );
        if (raw === undefined) {
          return yield* new NoteNotFoundError({ id });
        }
        return toNote(decodeNoteRow(raw));
      }),
  );

  const remove = Effect.fn("SqliteNotesRepository.delete")(
    (id: NoteId): Effect.Effect<void, NoteNotFoundError | DbOperationError> =>
      Effect.gen(function* () {
        const result = yield* runSync("deleteNote", () =>
          db.prepare(DELETE_NOTE_BY_ID_SQL).run(id),
        );
        if (Number(result.changes) === 0) {
          return yield* new NoteNotFoundError({ id });
        }
      }),
  );

  return { list, get, create, update, delete: remove };
};

export const SqliteNotesRepositoryLayer = Layer.effect(
  NotesRepository,
  Effect.gen(function* () {
    const databasePath = yield* Config.String("DATABASE_PATH").pipe(
      Config.withDefault("./data/app.db"),
    );
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    if (databasePath !== ":memory:") {
      yield* fs.makeDirectory(path.dirname(databasePath), { recursive: true });
    }

    const database = yield* Effect.acquireRelease(
      Effect.try({
        try: () => new DatabaseSync(databasePath),
        catch: (cause) => new DbOperationError({ operation: "openDatabase", cause }),
      }),
      (db) => Effect.sync(() => db.close()),
    );

    yield* configureSqliteDatabase(database);
    yield* migrateSqliteDatabase(database);

    return makeSqliteNotesRepository(database);
  }),
);
