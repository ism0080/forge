import { Schema } from "effect";

export { APP_CONFIG } from "./app-config.js";
export type { AppConfig } from "./app-config.js";

export const NoteId = Schema.String.pipe(Schema.brand("NoteId"));
export type NoteId = Schema.Schema.Type<typeof NoteId>;

export const Port = Schema.NumberFromString.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  Schema.brand("Port"),
);
export type Port = Schema.Schema.Type<typeof Port>;

export const NoteSchema = Schema.Struct({
  id: NoteId,
  title: Schema.String,
  body: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Note = Schema.Schema.Type<typeof NoteSchema>;

export const CreateNoteInputSchema = Schema.Struct({
  title: Schema.NonEmptyString,
  body: Schema.optional(Schema.String),
});
export type CreateNoteInput = Schema.Schema.Type<typeof CreateNoteInputSchema>;

export const UpdateNoteInputSchema = Schema.Struct({
  title: Schema.optional(Schema.NonEmptyString),
  body: Schema.optional(Schema.String),
});
export type UpdateNoteInput = Schema.Schema.Type<typeof UpdateNoteInputSchema>;

export const NoteResponseSchema = Schema.Struct({
  note: NoteSchema,
});
export type NoteResponse = Schema.Schema.Type<typeof NoteResponseSchema>;

export const NotesListResponseSchema = Schema.Struct({
  notes: Schema.Array(NoteSchema),
});
export type NotesListResponse = Schema.Schema.Type<typeof NotesListResponseSchema>;

export const DeleteNoteResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
});
export type DeleteNoteResponse = Schema.Schema.Type<typeof DeleteNoteResponseSchema>;

export const S3ObjectRefSchema = Schema.Struct({
  bucket: Schema.String,
  key: Schema.String,
});
export type S3ObjectRef = Schema.Schema.Type<typeof S3ObjectRefSchema>;

export const PutObjectInputSchema = Schema.Struct({
  bucket: Schema.String,
  key: Schema.String,
  body: Schema.Uint8Array,
  contentType: Schema.optional(Schema.String),
});
export type PutObjectInput = Schema.Schema.Type<typeof PutObjectInputSchema>;

export class NoteNotFoundError extends Schema.TaggedError<
  NoteNotFoundError,
  { readonly brand: unique symbol }
>()("NoteNotFoundError", { id: NoteId }, { httpApiStatus: 404 }) {}

export class UnauthorizedError extends Schema.TaggedError<
  UnauthorizedError,
  { readonly brand: unique symbol }
>()("UnauthorizedError", { message: Schema.String }, { httpApiStatus: 401 }) {}

export class InternalError extends Schema.TaggedError<
  InternalError,
  { readonly brand: unique symbol }
>()("InternalError", { message: Schema.String }, { httpApiStatus: 500 }) {}

export class DbOperationError extends Schema.TaggedError<
  DbOperationError,
  { readonly brand: unique symbol }
>()("DbOperationError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

export class StorageError extends Schema.TaggedError<
  StorageError,
  { readonly brand: unique symbol }
>()("StorageError", {
  operation: Schema.String,
  bucket: Schema.String,
  key: Schema.String,
  cause: Schema.Defect(),
}) {}

export class StorageNotFoundError extends Schema.TaggedError<
  StorageNotFoundError,
  { readonly brand: unique symbol }
>()("StorageNotFoundError", {
  bucket: Schema.String,
  key: Schema.String,
}) {}

export class CliError extends Schema.TaggedError<CliError, { readonly brand: unique symbol }>()(
  "CliError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override toString(): string {
    return this.message;
  }
}
