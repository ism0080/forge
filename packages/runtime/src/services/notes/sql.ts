import { NoteId, type Note } from "@app/core";
import { Schema } from "effect";

export const NoteRowSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  body: Schema.String,
  created_at: Schema.String,
  updated_at: Schema.String,
});

export type NoteRow = Schema.Schema.Type<typeof NoteRowSchema>;
export const NoteRowsSchema = Schema.Array(NoteRowSchema);

const SELECT_COLUMNS = "id, title, body, created_at, updated_at";

export const SELECT_ALL_NOTES_SQL = `SELECT ${SELECT_COLUMNS} FROM notes ORDER BY created_at DESC, id DESC`;
export const SELECT_NOTE_BY_ID_SQL = `SELECT ${SELECT_COLUMNS} FROM notes WHERE id = ?`;
export const INSERT_NOTE_SQL =
  "INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)";
export const UPDATE_NOTE_SQL =
  "UPDATE notes SET title = COALESCE(?, title), body = COALESCE(?, body), updated_at = ? WHERE id = ? RETURNING id, title, body, created_at, updated_at";
export const DELETE_NOTE_BY_ID_SQL = "DELETE FROM notes WHERE id = ?";

export const toNote = (row: NoteRow): Note => ({
  id: NoteId.make(row.id),
  title: row.title,
  body: row.body,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
