import {
  DbDocumentDataSchema,
  DbDocumentSchema,
  DbOperationError,
  DocumentId,
  DocumentNotFoundError,
  SchemaInvalidInputError,
  SchemaMigrationError,
  SchemaRowConflictError,
  SchemaRowNotFoundError,
  SiteId,
  VersionConflictError,
} from "@ism0080/forge-core";
import type {
  CollectionId,
  DbCreateInput,
  DbDeleteInput,
  DbDocument,
  DbListQuery,
  DbSortBy,
  DbSortDir,
  DbUpdateInput,
  SchemaRowData,
} from "@ism0080/forge-core";
import { Digest } from "effect/crypto";
import { Effect, Layer, Match, Predicate, Schema } from "effect";
import {
  type DatabaseApi,
  DatabaseService,
  DbClockLayer,
  DbClockService,
  DbEventsService,
  parseLimit,
  parseSortBy,
  parseSortDir,
  randomId,
  type SchemaApi,
  type SchemaListQuery,
  type SchemaMigration,
  type SchemaMigrationResult,
  type SchemaRowDeleteInput,
  type SchemaRowError,
  type SchemaRowUpdateInput,
  SchemaService,
} from "@ism0080/forge-runtime";

const FIELD_NAME_PATTERN = /^[A-Za-z0-9_]+$/;
const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const INTERNAL_TABLE_PREFIX = "_forge_";
const MIGRATION_BREAKPOINT = "--> statement-breakpoint";
const MANAGED_FIELDS = new Set([
  "id",
  "version",
  "createdAt",
  "updatedAt",
  "created_at",
  "updated_at",
]);

const MAX_MIGRATION_COUNT = 100;
const MAX_MIGRATION_BYTES = 1_000_000;
const MAX_MIGRATION_BUNDLE_BYTES = 5_000_000;
const MIGRATION_TIMEOUT_MS = 30_000;

const findProtectedMigrationReference = (sql: string): string | undefined => {
  const withoutStringsAndComments = sql
    .replaceAll(/'(?:''|[^'])*'/g, "''")
    .replaceAll(/--[^\n]*/g, " ")
    .replaceAll(/\/\*[\s\S]*?\*\//g, " ");
  for (const match of withoutStringsAndComments.matchAll(/[A-Za-z_][A-Za-z0-9_$]*/g)) {
    const identifier = match[0];
    const normalized = identifier.toLowerCase();
    if (normalized.startsWith("_forge_") || normalized === "documents") {
      return identifier;
    }
  }
  return undefined;
};

const DbDocumentDataFromJson = Schema.fromJsonString(DbDocumentDataSchema);

const DocumentRowSchema = Schema.Struct({
  collection: Schema.String,
  id: Schema.String,
  data: Schema.String,
  version: Schema.Number,
  created_at: Schema.String,
  updated_at: Schema.String,
});
type DocumentRow = Schema.Schema.Type<typeof DocumentRowSchema>;
const DocumentRowsSchema = Schema.Array(DocumentRowSchema);

const StoredMigrationsSchema = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    hash: Schema.String,
  }),
);
const TableInfoRowSchema = Schema.Struct({ name: Schema.String });
const TableInfoRowsSchema = Schema.Array(TableInfoRowSchema);

const ListCursorFromJson = Schema.fromJsonString(
  Schema.Struct({
    created: Schema.String,
    id: Schema.String,
  }),
);

const SqliteColumnValueSchema = Schema.Union([
  Schema.Null,
  Schema.String,
  Schema.BigInt,
  Schema.Uint8Array,
  Schema.Finite,
]);
type SqlValue = string | number | bigint | Uint8Array | null;

const INVALID_SQLITE_VALUE_MESSAGE = (column: string): string =>
  `column "${column}" must be a SQLite string, number, bigint, byte array, or null`;

const toSchemaInvalidInputError = (cause: unknown): SchemaInvalidInputError =>
  cause instanceof SchemaInvalidInputError
    ? cause
    : new SchemaInvalidInputError({ message: String(cause) });

const quoteIdentifier = (identifier: string): string => `"${identifier}"`;

interface Cursor {
  readonly createdAt: string;
  readonly id: string;
}

const decodeCursor = (cursor: string): Cursor | undefined => {
  const [createdAt, id] = cursor.split("|");
  if (!createdAt || !id) {
    return undefined;
  }
  return { createdAt, id };
};

const cursorForDocument = (row: DocumentRow): string => `${row.created_at}|${row.id}`;

const sortColumn = Match.type<DbSortBy>().pipe(
  Match.when("createdAt", () => "created_at"),
  Match.when("updatedAt", () => "updated_at"),
  Match.when("id", () => "id"),
  Match.exhaustive,
);

interface SqlClause {
  readonly sql: string;
  readonly params: ReadonlyArray<SqlValue>;
}

const buildFilterClause = (whereField: string, whereValue: string): SqlClause => {
  const jsonPath = `$.${whereField}`;
  return {
    sql: `AND (
      (json_type(data, ?) IN ('text', 'integer', 'real') AND CAST(json_extract(data, ?) AS TEXT) = ?)
      OR (json_type(data, ?) IN ('true', 'false') AND ((json_extract(data, ?) = 1 AND ? = 'true') OR (json_extract(data, ?) = 0 AND ? = 'false')))
    )`,
    params: [jsonPath, jsonPath, whereValue, jsonPath, jsonPath, whereValue, jsonPath, whereValue],
  };
};

const buildKeysetClause = (
  sortBy: DbSortBy,
  column: string,
  sortDir: DbSortDir,
  cursor: Cursor,
  cursorKey: string,
): SqlClause => {
  const comparator = sortDir === "asc" ? ">" : "<";
  if (sortBy === "id") {
    return { sql: `AND id ${comparator} ?`, params: [cursor.id] };
  }
  return {
    sql: `AND (${column} ${comparator} ? OR (${column} = ? AND id ${comparator} ?))`,
    params: [cursorKey, cursorKey, cursor.id],
  };
};

const buildSearchClause = (search: string): SqlClause | undefined => {
  const trimmed = search.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const escaped = trimmed.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
  return {
    sql: "AND data LIKE ? ESCAPE '\\'",
    params: [`%${escaped}%`],
  };
};

const runStatement = <A>(
  operation: string,
  run: () => Promise<A>,
): Effect.Effect<A, DbOperationError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new DbOperationError({ operation, cause }),
  });

const encodeDocumentData = (data: DbDocument["data"]): string =>
  Schema.encodeSync(DbDocumentDataFromJson)(data);

const parseDocumentRow = (
  siteId: SiteId,
  collection: CollectionId,
  row: DocumentRow,
): Effect.Effect<DbDocument, DbOperationError> =>
  Effect.gen(function* () {
    const data = yield* Effect.try({
      try: () => Schema.decodeUnknownSync(DbDocumentDataFromJson)(row.data),
      catch: (cause) => new DbOperationError({ operation: "parseDocument", cause }),
    });
    return yield* Schema.decodeUnknownEffect(DbDocumentSchema)({
      id: row.id,
      siteId,
      collection,
      data,
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }).pipe(
      Effect.mapError((cause) => new DbOperationError({ operation: "parseDocument", cause })),
    );
  });

const validateTableIdentifier = (table: string): void => {
  if (!SAFE_IDENTIFIER_PATTERN.test(table) || table.startsWith(INTERNAL_TABLE_PREFIX)) {
    throw new SchemaInvalidInputError({ message: `invalid table name "${table}"` });
  }
};

const validateColumnIdentifier = (column: string): void => {
  if (!SAFE_IDENTIFIER_PATTERN.test(column)) {
    throw new SchemaInvalidInputError({ message: `invalid column name "${column}"` });
  }
};

const validateDataColumns = (
  columns: ReadonlySet<string>,
  data: SchemaRowData,
): ReadonlyArray<string> => {
  const names = Object.keys(data);
  for (const name of names) {
    validateColumnIdentifier(name);
    if (MANAGED_FIELDS.has(name)) {
      throw new SchemaInvalidInputError({ message: `"${name}" is a managed column` });
    }
    if (!columns.has(name)) {
      throw new SchemaInvalidInputError({ message: `unknown column "${name}"` });
    }
  }
  return names;
};

const makeListCursor = (row: SchemaRowData, createdColumn: string): string | undefined => {
  const created = row[createdColumn];
  const id = row["id"];
  if (created === undefined || created === null || id === undefined || id === null) {
    return undefined;
  }
  return Schema.encodeSync(ListCursorFromJson)({
    created: String(created),
    id: String(id),
  });
};

const parseListCursor = (
  cursor: string | undefined,
  createdColumn: string,
  comparator: ">" | "<",
): Effect.Effect<{ readonly sql: string; readonly params: ReadonlyArray<string> }> =>
  cursor === undefined
    ? Effect.succeed({ sql: "", params: [] })
    : Schema.decodeUnknownEffect(ListCursorFromJson)(cursor).pipe(
        Effect.matchEffect({
          onFailure: () => Effect.succeed({ sql: "", params: [] }),
          onSuccess: ({ created, id }) =>
            Effect.succeed({
              sql: `AND (${quoteIdentifier(createdColumn)} ${comparator} ? OR (${quoteIdentifier(createdColumn)} = ? AND ${quoteIdentifier("id")} ${comparator} ?))`,
              params: [created, created, id],
            }),
        }),
      );

const makeDatabase = (db: D1Database) =>
  Effect.gen(function* () {
    const events = yield* DbEventsService;
    const clock = yield* DbClockService;

    const createDocument = Effect.fn("Database.createDocument")(
      (
        siteId: SiteId,
        collection: CollectionId,
        input: DbCreateInput,
      ): Effect.Effect<DbDocument, DbOperationError> =>
        Effect.gen(function* () {
          const id = input.id ?? DocumentId.make(yield* randomId);
          const createdAt = yield* clock.currentTimeIso;
          const document: DbDocument = {
            id,
            siteId,
            collection,
            data: input.data,
            version: 1,
            createdAt,
            updatedAt: createdAt,
          };

          yield* runStatement("createDocument", () =>
            db
              .prepare(
                `INSERT INTO documents (id, site_id, collection, data, version, created_at, updated_at)
                 VALUES (?, ?, ?, ?, 1, ?, ?)`,
              )
              .bind(id, siteId, collection, encodeDocumentData(document.data), createdAt, createdAt)
              .run(),
          );

          yield* events.publish({
            type: "created",
            siteId,
            collection,
            id,
            document,
            at: createdAt,
          });

          return document;
        }),
    );

    const readDocumentRow = (
      siteId: SiteId,
      collection: CollectionId,
      id: DocumentId,
    ): Effect.Effect<DocumentRow | undefined, DbOperationError> =>
      runStatement("parseDocument", async () => {
        const raw = await db
          .prepare(
            `SELECT collection, id, data, version, created_at, updated_at
             FROM documents
             WHERE site_id = ? AND collection = ? AND id = ?`,
          )
          .bind(siteId, collection, id)
          .first<DocumentRow>();
        if (raw === null) {
          return undefined;
        }
        return Schema.decodeUnknownSync(DocumentRowSchema)(raw);
      });

    const getDocument = Effect.fn("Database.getDocument")(
      (
        siteId: SiteId,
        collection: CollectionId,
        id: DocumentId,
      ): Effect.Effect<DbDocument, DocumentNotFoundError | DbOperationError> =>
        Effect.gen(function* () {
          const row = yield* readDocumentRow(siteId, collection, id);
          if (row === undefined) {
            return yield* new DocumentNotFoundError({ siteId, collection, id });
          }
          return yield* parseDocumentRow(siteId, collection, row);
        }),
    );

    const updateDocument = Effect.fn("Database.updateDocument")(
      (
        siteId: SiteId,
        collection: CollectionId,
        id: DocumentId,
        input: DbUpdateInput,
      ): Effect.Effect<
        DbDocument,
        DbOperationError | VersionConflictError | DocumentNotFoundError
      > =>
        Effect.gen(function* () {
          const updatedAt = yield* clock.currentTimeIso;
          const row = yield* readDocumentRow(siteId, collection, id);
          if (row === undefined) {
            return yield* new DocumentNotFoundError({ siteId, collection, id });
          }
          if (input.expectedVersion !== undefined && row.version !== input.expectedVersion) {
            return yield* new VersionConflictError({
              id,
              expectedVersion: input.expectedVersion,
              actualVersion: row.version,
            });
          }

          const result = yield* runStatement("updateDocument", () =>
            db
              .prepare(
                `UPDATE documents
                 SET data = ?, version = version + 1, updated_at = ?
                 WHERE site_id = ? AND collection = ? AND id = ? AND version = ?`,
              )
              .bind(encodeDocumentData(input.data), updatedAt, siteId, collection, id, row.version)
              .run(),
          );

          if (result.meta.changes === 0) {
            return yield* new VersionConflictError({
              id,
              expectedVersion: input.expectedVersion ?? row.version,
              actualVersion: row.version,
            });
          }

          const updated: DbDocument = {
            id,
            siteId,
            collection,
            data: input.data,
            version: row.version + 1,
            createdAt: row.created_at,
            updatedAt,
          };

          yield* events.publish({
            type: "updated",
            siteId,
            collection,
            id,
            document: updated,
            at: updatedAt,
          });

          return updated;
        }),
    );

    const deleteDocument = Effect.fn("Database.deleteDocument")(
      (
        siteId: SiteId,
        collection: CollectionId,
        id: DocumentId,
        input?: DbDeleteInput,
      ): Effect.Effect<void, DbOperationError | VersionConflictError | DocumentNotFoundError> =>
        Effect.gen(function* () {
          const row = yield* readDocumentRow(siteId, collection, id);
          if (row === undefined) {
            return yield* new DocumentNotFoundError({ siteId, collection, id });
          }
          if (input?.expectedVersion !== undefined && row.version !== input.expectedVersion) {
            return yield* new VersionConflictError({
              id,
              expectedVersion: input.expectedVersion,
              actualVersion: row.version,
            });
          }

          const result = yield* runStatement("deleteDocument", () =>
            db
              .prepare(
                `DELETE FROM documents
                 WHERE site_id = ? AND collection = ? AND id = ? AND version = ?`,
              )
              .bind(siteId, collection, id, row.version)
              .run(),
          );
          if (result.meta.changes === 0) {
            return yield* new VersionConflictError({
              id,
              expectedVersion: input?.expectedVersion ?? row.version,
              actualVersion: row.version,
            });
          }

          const at = yield* clock.currentTimeIso;
          yield* events.publish({
            type: "deleted",
            siteId,
            collection,
            id,
            at,
          });
        }),
    );

    const resolveCursor = (
      siteId: SiteId,
      collection: CollectionId,
      query: DbListQuery | undefined,
      sortBy: DbSortBy,
    ): Effect.Effect<
      { cursor: Cursor | undefined; cursorKey: string | undefined },
      DbOperationError
    > =>
      Effect.gen(function* () {
        const cursor = query?.cursor !== undefined ? decodeCursor(query.cursor) : undefined;
        if (cursor === undefined) {
          return { cursor, cursorKey: undefined };
        }
        if (sortBy === "id") {
          return { cursor, cursorKey: cursor.id };
        }
        if (sortBy === "createdAt") {
          return { cursor, cursorKey: cursor.createdAt };
        }
        const row = yield* runStatement("listDocuments", () =>
          db
            .prepare(
              "SELECT updated_at FROM documents WHERE site_id = ? AND collection = ? AND id = ? AND created_at = ?",
            )
            .bind(siteId, collection, cursor.id, cursor.createdAt)
            .first<{ readonly updated_at?: string }>(),
        );
        const updatedAt = row?.updated_at;
        return Predicate.isString(updatedAt)
          ? { cursor, cursorKey: updatedAt }
          : { cursor: undefined, cursorKey: undefined };
      });

    const listDocuments = Effect.fn("Database.listDocuments")(
      (
        siteId: SiteId,
        collection: CollectionId,
        query?: DbListQuery,
      ): Effect.Effect<
        { documents: ReadonlyArray<DbDocument>; nextCursor?: string },
        DbOperationError
      > =>
        Effect.gen(function* () {
          const limit = parseLimit(query);
          const sortBy = parseSortBy(query);
          const sortDir = parseSortDir(query);
          const column = sortColumn(sortBy);

          const { cursor, cursorKey } = yield* resolveCursor(siteId, collection, query, sortBy);

          const whereField = query?.whereField;
          const whereValue = query?.whereValue ?? "";
          if (whereField !== undefined && !FIELD_NAME_PATTERN.test(whereField)) {
            return { documents: [] };
          }

          const keyset: SqlClause =
            cursor !== undefined && cursorKey !== undefined
              ? buildKeysetClause(sortBy, column, sortDir, cursor, cursorKey)
              : { sql: "", params: [] };
          const filter =
            whereField !== undefined ? buildFilterClause(whereField, whereValue) : undefined;
          const search = query?.search !== undefined ? buildSearchClause(query.search) : undefined;

          const orderDirection = sortDir === "asc" ? "ASC" : "DESC";
          const sql = `
            SELECT collection, id, data, version, created_at, updated_at
            FROM documents
            WHERE site_id = ? AND collection = ?
              ${keyset.sql}
              ${filter?.sql ?? ""}
              ${search?.sql ?? ""}
            ORDER BY ${column} ${orderDirection}, id ${orderDirection}
            LIMIT ?
          `;

          const rows = yield* runStatement("listDocuments", async () => {
            const raw = await db
              .prepare(sql)
              .bind(
                siteId,
                collection,
                ...keyset.params,
                ...(filter?.params ?? []),
                ...(search?.params ?? []),
                limit + 1,
              )
              .all<DocumentRow>();
            return Schema.decodeUnknownSync(DocumentRowsSchema)(raw.results);
          });

          const hasMore = rows.length > limit;
          const page = hasMore ? rows.slice(0, limit) : rows;
          const documents = yield* Effect.forEach(page, (row) =>
            parseDocumentRow(siteId, collection, row),
          );
          const tail = page[page.length - 1];
          const nextCursor = hasMore && tail !== undefined ? cursorForDocument(tail) : undefined;

          return nextCursor !== undefined ? { documents, nextCursor } : { documents };
        }),
    );

    return {
      createDocument,
      listDocuments,
      getDocument,
      updateDocument,
      deleteDocument,
    } satisfies DatabaseApi;
  });

export const makeD1DatabaseLayer = (
  db: D1Database,
): Layer.Layer<DatabaseService, never, DbEventsService> =>
  Layer.effect(DatabaseService, makeDatabase(db)).pipe(Layer.provide(DbClockLayer));

const MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS _forge_schema_migrations (
  site_id TEXT NOT NULL,
  id TEXT NOT NULL,
  hash TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  deployment_id TEXT NOT NULL,
  PRIMARY KEY (site_id, id)
)`;
const SELECT_MIGRATIONS_SQL = `SELECT id, hash FROM _forge_schema_migrations
  WHERE site_id = ? ORDER BY applied_at ASC, rowid ASC`;
const INSERT_MIGRATION_SQL = `INSERT INTO _forge_schema_migrations
  (site_id, id, hash, applied_at, duration_ms, deployment_id) VALUES (?, ?, ?, ?, ?, ?)`;

const makeSchema = (db: D1Database) =>
  Effect.gen(function* () {
    const events = yield* DbEventsService;
    const clock = yield* DbClockService;
    const digest = yield* Digest.Digest;

    const ensureMigrationsTable = (): Effect.Effect<void, DbOperationError> =>
      runStatement("applyMigrations", async () => {
        await db.exec(MIGRATIONS_TABLE_SQL);
      });

    const getTableColumns = (
      table: string,
    ): Effect.Effect<ReadonlySet<string>, SchemaInvalidInputError | DbOperationError> =>
      Effect.gen(function* () {
        yield* Effect.try({
          try: () => validateTableIdentifier(table),
          catch: toSchemaInvalidInputError,
        });
        const rows = yield* runStatement("inspectTable", async () => {
          const result = await db
            .prepare(`PRAGMA table_info(${quoteIdentifier(table)})`)
            .all<{ readonly name?: string }>();
          return Schema.decodeUnknownSync(TableInfoRowsSchema)(result.results);
        });
        if (rows.length === 0) {
          return yield* new SchemaInvalidInputError({ message: `unknown table "${table}"` });
        }
        const columns = new Set(rows.map((row) => row.name));
        if (!columns.has("id") || !columns.has("version")) {
          return yield* new SchemaInvalidInputError({
            message: `table "${table}" must have id and version columns for row CRUD`,
          });
        }
        return columns;
      });

    const selectRow = (
      table: string,
      id: string,
    ): Effect.Effect<SchemaRowData | undefined, DbOperationError> =>
      runStatement("selectRow", async () => {
        const row = await db
          .prepare(`SELECT * FROM ${quoteIdentifier(table)} WHERE ${quoteIdentifier("id")} = ?`)
          .bind(id)
          .first();
        return row === null ? undefined : row;
      });

    const applyMigrations = Effect.fn("Schema.applyMigrations")(
      (
        siteId: SiteId,
        migrations: ReadonlyArray<SchemaMigration>,
        deploymentId: string,
      ): Effect.Effect<SchemaMigrationResult, SchemaMigrationError | DbOperationError> =>
        Effect.gen(function* () {
          if (deploymentId.trim() === "") {
            return yield* new SchemaMigrationError({ message: "deployment id must not be empty" });
          }
          if (migrations.length > MAX_MIGRATION_COUNT) {
            return yield* new SchemaMigrationError({
              message: `migration count exceeds limit of ${MAX_MIGRATION_COUNT}`,
            });
          }
          const encoder = new TextEncoder();
          const seenIds = new Set<string>();
          let bundleBytes = 0;
          for (const migration of migrations) {
            if (migration.id.trim() === "") {
              return yield* new SchemaMigrationError({ message: "migration id must not be empty" });
            }
            if (seenIds.has(migration.id)) {
              return yield* new SchemaMigrationError({
                message: `duplicate migration id "${migration.id}"`,
              });
            }
            seenIds.add(migration.id);
            const protectedReference = findProtectedMigrationReference(migration.sql);
            if (protectedReference !== undefined) {
              return yield* new SchemaMigrationError({
                message: `migration "${migration.id}" references protected table "${protectedReference}"`,
              });
            }
            const migrationBytes = encoder.encode(migration.sql).byteLength;
            if (migrationBytes > MAX_MIGRATION_BYTES) {
              return yield* new SchemaMigrationError({
                message: `migration "${migration.id}" exceeds ${MAX_MIGRATION_BYTES} bytes`,
              });
            }
            bundleBytes += migrationBytes;
          }
          if (bundleBytes > MAX_MIGRATION_BUNDLE_BYTES) {
            return yield* new SchemaMigrationError({
              message: `migration bundle exceeds ${MAX_MIGRATION_BUNDLE_BYTES} bytes`,
            });
          }

          yield* ensureMigrationsTable();
          const appliedAt = yield* clock.currentTimeMs;
          const submitted = yield* Effect.forEach(migrations, (migration) =>
            digest.digestHex(Digest.sha256, encoder.encode(migration.sql)).pipe(
              Effect.mapError(
                (cause) =>
                  new SchemaMigrationError({
                    message: `failed to hash migration "${migration.id}": ${String(cause)}`,
                  }),
              ),
              Effect.map((hash) => ({ ...migration, hash })),
            ),
          );

          const stored = yield* runStatement("applyMigrations", async () => {
            const result = await db
              .prepare(SELECT_MIGRATIONS_SQL)
              .bind(siteId)
              .all<{ readonly id: string; readonly hash: string }>();
            return Schema.decodeUnknownSync(StoredMigrationsSchema)(result.results);
          });

          for (let index = 0; index < stored.length; index += 1) {
            const applied = stored[index];
            const candidate = submitted[index];
            if (applied === undefined) continue;
            if (candidate === undefined || candidate.id !== applied.id) {
              return yield* new SchemaMigrationError({
                message: `previously applied migration "${applied.id}" is missing or out of order`,
              });
            }
            if (candidate.hash !== applied.hash) {
              return yield* new SchemaMigrationError({
                message: `migration "${applied.id}" hash changed after it was applied`,
              });
            }
          }

          const pending = submitted.slice(stored.length);
          const applyPending = Effect.gen(function* () {
            for (const migration of pending) {
              const migrationStartedAt = performance.now();
              const statements = migration.sql
                .split(MIGRATION_BREAKPOINT)
                .map((statement) => statement.trim())
                .filter((statement) => statement.length > 0);
              for (const statement of statements) {
                yield* runStatement("applyMigrations", async () => {
                  await db.exec(statement);
                });
              }
              const durationMs = Math.ceil(performance.now() - migrationStartedAt);
              yield* runStatement("applyMigrations", async () => {
                await db
                  .prepare(INSERT_MIGRATION_SQL)
                  .bind(siteId, migration.id, migration.hash, appliedAt, durationMs, deploymentId)
                  .run();
              });
            }
            return { applied: pending.map((migration) => migration.id) };
          });
          return yield* applyPending.pipe(
            Effect.timeout(`${MIGRATION_TIMEOUT_MS} millis`),
            Effect.catchTag("TimeoutError", () =>
              Effect.fail(
                new SchemaMigrationError({
                  message: `migration execution exceeded ${MIGRATION_TIMEOUT_MS}ms`,
                }),
              ),
            ),
          );
        }),
    );

    const getRow = Effect.fn("Schema.getRow")(
      (
        _siteId: SiteId,
        table: string,
        id: string,
      ): Effect.Effect<SchemaRowData | undefined, SchemaInvalidInputError | DbOperationError> =>
        Effect.gen(function* () {
          yield* getTableColumns(table);
          return yield* selectRow(table, id);
        }),
    );

    const listRows = Effect.fn("Schema.listRows")(
      (
        _siteId: SiteId,
        table: string,
        query?: SchemaListQuery,
      ): Effect.Effect<
        { rows: ReadonlyArray<SchemaRowData>; nextCursor?: string },
        SchemaInvalidInputError | DbOperationError
      > =>
        Effect.gen(function* () {
          const columns = yield* getTableColumns(table);
          const createdColumn = columns.has("created_at")
            ? "created_at"
            : columns.has("createdAt")
              ? "createdAt"
              : undefined;
          if (createdColumn === undefined) {
            return yield* new SchemaInvalidInputError({
              message: `table "${table}" must have a created_at or createdAt column to list rows`,
            });
          }

          const limit = parseLimit(query);
          const sortDir = query?.sortDir === "asc" ? "ASC" : "DESC";
          const comparator = query?.sortDir === "asc" ? ">" : "<";
          const keyset = yield* parseListCursor(query?.cursor, createdColumn, comparator);

          const sql = `SELECT * FROM ${quoteIdentifier(table)}
            WHERE 1 = 1 ${keyset.sql}
            ORDER BY ${quoteIdentifier(createdColumn)} ${sortDir}, ${quoteIdentifier("id")} ${sortDir}
            LIMIT ?`;

          const rows = yield* runStatement("listRows", async () => {
            const result = await db
              .prepare(sql)
              .bind(...keyset.params, limit + 1)
              .all();
            return result.results;
          });

          const hasMore = rows.length > limit;
          const page = hasMore ? rows.slice(0, limit) : rows;
          const tail = page[page.length - 1];
          const nextCursor =
            hasMore && tail !== undefined ? makeListCursor(tail, createdColumn) : undefined;

          return nextCursor !== undefined ? { rows: page, nextCursor } : { rows: page };
        }),
    );

    const insertRow = Effect.fn("Schema.insertRow")(
      (
        siteId: SiteId,
        table: string,
        data: SchemaRowData,
      ): Effect.Effect<SchemaRowData, SchemaRowError> =>
        Effect.gen(function* () {
          const columns = yield* getTableColumns(table);
          const dataColumns = yield* Effect.try({
            try: () => validateDataColumns(columns, data),
            catch: toSchemaInvalidInputError,
          });
          const id = DocumentId.make(yield* randomId);
          const createdAt = yield* clock.currentTimeMs;
          const values: Record<string, SqlValue> = {};
          values.id = id;
          values.version = 1;
          if (columns.has("created_at")) values.created_at = createdAt;
          else if (columns.has("createdAt")) values.createdAt = createdAt;
          if (columns.has("updated_at")) values.updated_at = createdAt;
          else if (columns.has("updatedAt")) values.updatedAt = createdAt;
          for (const column of dataColumns) {
            values[column] = yield* Effect.try({
              try: () => Schema.decodeUnknownSync(SqliteColumnValueSchema)(data[column]),
              catch: () =>
                new SchemaInvalidInputError({ message: INVALID_SQLITE_VALUE_MESSAGE(column) }),
            });
          }
          const insertColumns = Object.keys(values);
          const sql = `INSERT INTO ${quoteIdentifier(table)} (${insertColumns.map(quoteIdentifier).join(", ")}) VALUES (${insertColumns.map(() => "?").join(", ")})`;
          yield* runStatement("insertRow", async () => {
            await db
              .prepare(sql)
              .bind(...insertColumns.map((column) => values[column]!))
              .run();
          });
          const row = yield* selectRow(table, id);
          if (row === undefined) {
            return yield* new SchemaRowNotFoundError({ siteId, table, id });
          }
          yield* events.publish({
            type: "created",
            siteId,
            table,
            id,
            row,
            at: new Date(createdAt).toISOString(),
          });
          return row;
        }),
    );

    const updateRow = Effect.fn("Schema.updateRow")(
      (
        siteId: SiteId,
        table: string,
        id: string,
        input: SchemaRowUpdateInput,
      ): Effect.Effect<SchemaRowData, SchemaRowError> =>
        Effect.gen(function* () {
          const columns = yield* getTableColumns(table);
          const dataColumns = yield* Effect.try({
            try: () => validateDataColumns(columns, input.data),
            catch: toSchemaInvalidInputError,
          });
          const updatedAt = yield* clock.currentTimeMs;
          const values = yield* Effect.forEach(dataColumns, (column) =>
            Effect.try({
              try: () => Schema.decodeUnknownSync(SqliteColumnValueSchema)(input.data[column]),
              catch: () =>
                new SchemaInvalidInputError({ message: INVALID_SQLITE_VALUE_MESSAGE(column) }),
            }),
          );
          const existing = yield* selectRow(table, id);
          if (existing === undefined) {
            return yield* new SchemaRowNotFoundError({ siteId, table, id });
          }
          if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
            return yield* new SchemaRowConflictError({
              table,
              id,
              expectedVersion: input.expectedVersion,
              actualVersion: Predicate.isNumber(existing.version) ? existing.version : Number.NaN,
            });
          }
          const sets = dataColumns.map((column) => `${quoteIdentifier(column)} = ?`);
          const params: Array<SqlValue> = [...values];
          const updatedAtColumn = columns.has("updated_at")
            ? "updated_at"
            : columns.has("updatedAt")
              ? "updatedAt"
              : undefined;
          if (updatedAtColumn !== undefined) {
            sets.push(`${quoteIdentifier(updatedAtColumn)} = ?`);
            params.push(updatedAt);
          }
          sets.push(`${quoteIdentifier("version")} = ${quoteIdentifier("version")} + 1`);
          params.push(id);
          yield* runStatement("updateRow", async () => {
            await db
              .prepare(
                `UPDATE ${quoteIdentifier(table)} SET ${sets.join(", ")} WHERE ${quoteIdentifier("id")} = ?`,
              )
              .bind(...params)
              .run();
          });
          const row = yield* selectRow(table, id);
          if (row === undefined) {
            return yield* new SchemaRowNotFoundError({ siteId, table, id });
          }
          yield* events.publish({
            type: "updated",
            siteId,
            table,
            id: DocumentId.make(id),
            row,
            at: new Date(updatedAt).toISOString(),
          });
          return row;
        }),
    );

    const deleteRow = Effect.fn("Schema.deleteRow")(
      (
        siteId: SiteId,
        table: string,
        id: string,
        input?: SchemaRowDeleteInput,
      ): Effect.Effect<void, SchemaRowError> =>
        Effect.gen(function* () {
          yield* getTableColumns(table);
          const existing = yield* selectRow(table, id);
          if (existing === undefined) {
            return yield* new SchemaRowNotFoundError({ siteId, table, id });
          }
          if (input?.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
            return yield* new SchemaRowConflictError({
              table,
              id,
              expectedVersion: input.expectedVersion,
              actualVersion: Predicate.isNumber(existing.version) ? existing.version : Number.NaN,
            });
          }
          yield* runStatement("deleteRow", async () => {
            await db
              .prepare(`DELETE FROM ${quoteIdentifier(table)} WHERE ${quoteIdentifier("id")} = ?`)
              .bind(id)
              .run();
          });
          const at = yield* clock.currentTimeIso;
          yield* events.publish({
            type: "deleted",
            siteId,
            table,
            id: DocumentId.make(id),
            at,
          });
        }),
    );

    return {
      applyMigrations,
      getRow,
      listRows,
      insertRow,
      updateRow,
      deleteRow,
    } satisfies SchemaApi;
  });

export const makeD1SchemaLayer = (
  db: D1Database,
): Layer.Layer<SchemaService, never, DbEventsService> =>
  Layer.effect(SchemaService, makeSchema(db)).pipe(
    Layer.provide(Layer.mergeAll(DbClockLayer, Digest.layerWebCrypto)),
  );
