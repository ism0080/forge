import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api";
import {
  CreateNoteInputSchema,
  DeleteNoteResponseSchema,
  InternalError,
  NoteId,
  NoteNotFoundError,
  NoteResponseSchema,
  NotesListResponseSchema,
  UpdateNoteInputSchema,
} from "../index.js";

const NotesErrors = [NoteNotFoundError, InternalError];

export const NotesGroup = HttpApiGroup.make("notes").add(
  HttpApiEndpoint.get("notes.list", "/api/notes", {
    success: NotesListResponseSchema,
    error: InternalError,
  }).annotateMerge(
    OpenApi.annotations({
      summary: "List notes",
      description: "Returns all notes ordered by most recently created first.",
    }),
  ),
  HttpApiEndpoint.get("notes.get", "/api/notes/:id", {
    success: NoteResponseSchema,
    error: NotesErrors,
    params: Schema.Struct({ id: NoteId }),
  }).annotateMerge(
    OpenApi.annotations({
      summary: "Get note",
      description: "Returns a single note by id.",
    }),
  ),
  HttpApiEndpoint.post("notes.create", "/api/notes", {
    success: NoteResponseSchema.pipe(HttpApiSchema.status("Created")),
    error: InternalError,
    payload: CreateNoteInputSchema,
  }).annotateMerge(
    OpenApi.annotations({
      summary: "Create note",
      description: "Creates a new note with a title and optional body.",
    }),
  ),
  HttpApiEndpoint.patch("notes.update", "/api/notes/:id", {
    success: NoteResponseSchema,
    error: NotesErrors,
    params: Schema.Struct({ id: NoteId }),
    payload: UpdateNoteInputSchema,
  }).annotateMerge(
    OpenApi.annotations({
      summary: "Update note",
      description: "Updates the title and/or body of an existing note.",
    }),
  ),
  HttpApiEndpoint.delete("notes.delete", "/api/notes/:id", {
    success: DeleteNoteResponseSchema,
    error: NotesErrors,
    params: Schema.Struct({ id: NoteId }),
  }).annotateMerge(
    OpenApi.annotations({
      summary: "Delete note",
      description: "Deletes a note by id.",
    }),
  ),
);
