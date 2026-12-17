import type { CreateNoteInput, UpdateNoteInput } from "@app/core";
import { Effect } from "effect";
import type { Mutable } from "effect/Types";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "@app/core/api";
import { NotesRepository } from "../services/notes/repository.js";
import { toInternalError } from "./errors.js";

export const NotesHandler = HttpApiBuilder.group(Api, "notes", (handlers) =>
  handlers
    .handle("notes.list", () =>
      Effect.gen(function* () {
        const repository = yield* NotesRepository;
        const notes = yield* repository
          .list()
          .pipe(Effect.catchTag("DbOperationError", toInternalError("notes")));
        return { notes };
      }),
    )
    .handle("notes.get", ({ params }) =>
      Effect.gen(function* () {
        const repository = yield* NotesRepository;
        return yield* repository.get(params.id).pipe(
          Effect.catchTag("DbOperationError", toInternalError("notes")),
          Effect.map((note) => ({ note })),
        );
      }),
    )
    .handle("notes.create", ({ payload }) =>
      Effect.gen(function* () {
        const repository = yield* NotesRepository;
        const input: Mutable<CreateNoteInput> = { title: payload.title };
        if (payload.body !== undefined) {
          input.body = payload.body;
        }
        return yield* repository.create(input).pipe(
          Effect.catchTag("DbOperationError", toInternalError("notes")),
          Effect.map((note) => ({ note })),
        );
      }),
    )
    .handle("notes.update", ({ params, payload }) =>
      Effect.gen(function* () {
        const repository = yield* NotesRepository;
        const input: Mutable<UpdateNoteInput> = {};
        if (payload.title !== undefined) {
          input.title = payload.title;
        }
        if (payload.body !== undefined) {
          input.body = payload.body;
        }
        return yield* repository.update(params.id, input).pipe(
          Effect.catchTag("DbOperationError", toInternalError("notes")),
          Effect.map((note) => ({ note })),
        );
      }),
    )
    .handle("notes.delete", ({ params }) =>
      Effect.gen(function* () {
        const repository = yield* NotesRepository;
        yield* repository
          .delete(params.id)
          .pipe(Effect.catchTag("DbOperationError", toInternalError("notes")));
        return { ok: true as const };
      }),
    ),
);
