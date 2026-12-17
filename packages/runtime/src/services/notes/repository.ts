import type { CreateNoteInput, Note, UpdateNoteInput } from "@app/core";
import { DbOperationError, NoteId, NoteNotFoundError } from "@app/core";
import { Clock, Context, Effect, Random } from "effect";

export interface NotesRepositoryApi {
  readonly list: () => Effect.Effect<ReadonlyArray<Note>, DbOperationError>;
  readonly get: (id: NoteId) => Effect.Effect<Note, NoteNotFoundError | DbOperationError>;
  readonly create: (input: CreateNoteInput) => Effect.Effect<Note, DbOperationError>;
  readonly update: (
    id: NoteId,
    input: UpdateNoteInput,
  ) => Effect.Effect<Note, NoteNotFoundError | DbOperationError>;
  readonly delete: (id: NoteId) => Effect.Effect<void, NoteNotFoundError | DbOperationError>;
}

export class NotesRepository extends Context.Service<NotesRepository, NotesRepositoryApi>()(
  "app/NotesRepository",
) {}

export const generateNoteId: Effect.Effect<NoteId> = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const random = yield* Random.next;
  const suffix = Math.floor(random * 0xffffffff)
    .toString(36)
    .padStart(8, "0");
  return NoteId.make(`note-${now.toString(36)}-${suffix}`);
});
