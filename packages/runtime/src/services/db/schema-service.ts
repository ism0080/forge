import {
  DbOperationError,
  SchemaInvalidInputError,
  SchemaMigrationError,
  SchemaRowConflictError,
  type SchemaRowData,
  SchemaRowNotFoundError,
  SiteId,
} from "@ism0080/forge-core";
import { Context, Effect } from "effect";

export interface SchemaMigration {
  readonly id: string;
  readonly sql: string;
}

export interface SchemaMigrationResult {
  readonly applied: ReadonlyArray<string>;
}

export {
  SchemaInvalidInputError,
  SchemaMigrationError,
  SchemaRowConflictError,
  SchemaRowNotFoundError,
};

export type SchemaRowError =
  | SchemaInvalidInputError
  | SchemaRowNotFoundError
  | SchemaRowConflictError
  | DbOperationError;

export interface SchemaRowUpdateInput {
  readonly data: SchemaRowData;
  readonly expectedVersion?: number | undefined;
}

export interface SchemaRowDeleteInput {
  readonly expectedVersion?: number | undefined;
}

export interface SchemaListQuery {
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
  readonly sortDir?: "asc" | "desc" | undefined;
}

export interface SchemaApi {
  readonly applyMigrations: (
    siteId: SiteId,
    migrations: ReadonlyArray<SchemaMigration>,
    deploymentId: string,
  ) => Effect.Effect<SchemaMigrationResult, SchemaMigrationError | DbOperationError>;
  readonly getRow: (
    siteId: SiteId,
    table: string,
    id: string,
  ) => Effect.Effect<SchemaRowData | undefined, SchemaInvalidInputError | DbOperationError>;
  readonly listRows: (
    siteId: SiteId,
    table: string,
    query?: SchemaListQuery,
  ) => Effect.Effect<
    { rows: ReadonlyArray<SchemaRowData>; nextCursor?: string },
    SchemaInvalidInputError | DbOperationError
  >;
  readonly insertRow: (
    siteId: SiteId,
    table: string,
    data: SchemaRowData,
  ) => Effect.Effect<SchemaRowData, SchemaRowError>;
  readonly updateRow: (
    siteId: SiteId,
    table: string,
    id: string,
    input: SchemaRowUpdateInput,
  ) => Effect.Effect<SchemaRowData, SchemaRowError>;
  readonly deleteRow: (
    siteId: SiteId,
    table: string,
    id: string,
    input?: SchemaRowDeleteInput,
  ) => Effect.Effect<void, SchemaRowError>;
}

export class SchemaService extends Context.Service<SchemaService, SchemaApi>()(
  "forge/SchemaService",
) {}
