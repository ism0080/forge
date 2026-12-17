import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { DatabaseSync } from "node:sqlite";
import { NoteId, NoteNotFoundError } from "@app/core";
import type { NotesRepositoryApi } from "@app/runtime";
import {
  applyMigrations,
  makeSqliteNotesRepository,
  openSqliteDatabase,
} from "../src/cartridges/db/index.js";

const withRepository = <A, E>(
  effect: (repository: NotesRepositoryApi) => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  Effect.gen(function* () {
    const database = openSqliteDatabase(":memory:");
    const repository = makeSqliteNotesRepository(database);
    return yield* effect(repository).pipe(Effect.ensuring(Effect.sync(() => database.close())));
  });

const withDatabase = <A, E>(
  effect: (database: DatabaseSync) => Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  Effect.gen(function* () {
    const database = new DatabaseSync(":memory:");
    return yield* effect(database).pipe(Effect.ensuring(Effect.sync(() => database.close())));
  });

describe("SqliteNotesRepository", () => {
  it.effect("creates, lists, gets, updates, and deletes notes", () =>
    withRepository((repository) =>
      Effect.gen(function* () {
        const created = yield* repository.create({ title: "First", body: "Body" });
        expect(created.id).toBeTypeOf("string");
        expect(created.title).toBe("First");
        expect(created.body).toBe("Body");
        expect(created.createdAt).toBe(created.updatedAt);

        const second = yield* repository.create({ title: "Second" });
        expect(second.body).toBe("");

        const listed = yield* repository.list();
        expect(listed).toHaveLength(2);
        expect(new Set(listed.map((note) => note.id))).toEqual(new Set([created.id, second.id]));

        const found = yield* repository.get(created.id);
        expect(found).toEqual(created);

        const updated = yield* repository.update(created.id, { title: "Edited" });
        expect(updated.title).toBe("Edited");
        expect(updated.body).toBe("Body");
        expect(updated.createdAt).toBe(created.createdAt);
        expect(updated.updatedAt).toBeTypeOf("string");

        yield* repository.delete(created.id);
        const missing = yield* repository.get(created.id).pipe(Effect.flip);
        expect(missing).toBeInstanceOf(NoteNotFoundError);
        if (missing instanceof NoteNotFoundError) {
          expect(missing.id).toBe(created.id);
        }
      }),
    ),
  );

  it.effect("updates only the body when no title is supplied", () =>
    withRepository((repository) =>
      Effect.gen(function* () {
        const created = yield* repository.create({ title: "Keep title", body: "Old" });
        const updated = yield* repository.update(created.id, { body: "New body" });
        expect(updated.title).toBe("Keep title");
        expect(updated.body).toBe("New body");
      }),
    ),
  );

  it.effect("does not re-execute already-applied migrations", () =>
    withDatabase((database) =>
      Effect.sync(() => {
        const migrations = [
          {
            id: "0001_probe",
            sql: "CREATE TABLE migration_probe (value TEXT NOT NULL); INSERT INTO migration_probe (value) VALUES ('applied');",
          },
        ];

        applyMigrations(database, migrations);
        applyMigrations(database, migrations);

        const probeRows = database.prepare("SELECT value FROM migration_probe").all();
        expect(probeRows).toEqual([{ value: "applied" }]);

        const appliedRows = database.prepare("SELECT id FROM _app_migrations").all();
        expect(appliedRows).toEqual([{ id: "0001_probe" }]);
      }),
    ),
  );

  it.effect("fails with NoteNotFoundError for missing notes", () =>
    withRepository((repository) =>
      Effect.gen(function* () {
        const id = NoteId.make("missing");
        const getError = yield* repository.get(id).pipe(Effect.flip);
        const updateError = yield* repository.update(id, { title: "Nope" }).pipe(Effect.flip);
        const deleteError = yield* repository.delete(id).pipe(Effect.flip);

        expect(getError).toBeInstanceOf(NoteNotFoundError);
        expect(updateError).toBeInstanceOf(NoteNotFoundError);
        expect(deleteError).toBeInstanceOf(NoteNotFoundError);
      }),
    ),
  );
});
