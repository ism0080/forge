import { Schema } from "effect";

export const SiteId = Schema.String.pipe(Schema.brand("SiteId"));
export type SiteId = Schema.Schema.Type<typeof SiteId>;

export const CollectionId = Schema.String.pipe(Schema.brand("CollectionId"));
export type CollectionId = Schema.Schema.Type<typeof CollectionId>;

export const DocumentId = Schema.String.pipe(Schema.brand("DocumentId"));
export type DocumentId = Schema.Schema.Type<typeof DocumentId>;

export const Port = Schema.NumberFromString.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  Schema.brand("Port"),
);
export type Port = Schema.Schema.Type<typeof Port>;

export const ForgeCloudConfigSchema = Schema.Struct({
  stack: Schema.optional(Schema.String),
  stage: Schema.optional(Schema.String),
  workerName: Schema.optional(Schema.String),
  bucketName: Schema.optional(Schema.String),
  databaseName: Schema.optional(Schema.String),
  migrations: Schema.optional(Schema.String),
  assetsDirectory: Schema.optional(Schema.String),
});
export type ForgeCloudConfig = Schema.Schema.Type<typeof ForgeCloudConfigSchema>;

export const ForgeConfigSchema = Schema.Struct({
  siteId: SiteId,
  entry: Schema.String,
  apiBaseUrl: Schema.String,
  spa: Schema.optional(Schema.Boolean),
  database: Schema.optional(
    Schema.Struct({
      migrations: Schema.String,
    }),
  ),
  cloud: Schema.optional(ForgeCloudConfigSchema),
});
export type ForgeConfig = Schema.Schema.Type<typeof ForgeConfigSchema>;
export const ForgeConfigFromJson = Schema.fromJsonString(ForgeConfigSchema);

export const CapabilityDescriptorSchema = Schema.Struct({
  id: Schema.String,
  description: Schema.String,
});
export type CapabilityDescriptor = Schema.Schema.Type<typeof CapabilityDescriptorSchema>;

export const PluginDescriptorSchema = Schema.Struct({
  id: Schema.String,
  capabilities: Schema.Array(CapabilityDescriptorSchema),
});
export type PluginDescriptor = Schema.Schema.Type<typeof PluginDescriptorSchema>;

export const PluginsListResponseSchema = Schema.Struct({
  plugins: Schema.Array(PluginDescriptorSchema),
});
export type PluginsListResponse = Schema.Schema.Type<typeof PluginsListResponseSchema>;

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

export const UploadInputSchema = Schema.Struct({
  path: Schema.String,
  contentBase64: Schema.String,
  contentType: Schema.optional(Schema.String),
});
export type UploadInput = Schema.Schema.Type<typeof UploadInputSchema>;

export const UploadQuerySchema = Schema.Struct({
  siteId: SiteId,
  path: Schema.String,
  contentType: Schema.optional(Schema.String),
});
export type UploadQuery = Schema.Schema.Type<typeof UploadQuerySchema>;

export const UploadResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  key: Schema.String,
});
export type UploadResponse = Schema.Schema.Type<typeof UploadResponseSchema>;

export const DbDocumentDataSchema = Schema.Record(Schema.String, Schema.Unknown);
export type DbDocumentData = Schema.Schema.Type<typeof DbDocumentDataSchema>;

export const SchemaRowDataSchema = Schema.Record(Schema.String, Schema.Unknown);
export type SchemaRowData = Schema.Schema.Type<typeof SchemaRowDataSchema>;

export const DbDocumentSchema = Schema.Struct({
  id: DocumentId,
  siteId: SiteId,
  collection: CollectionId,
  data: DbDocumentDataSchema,
  version: Schema.Finite,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type DbDocument = Schema.Schema.Type<typeof DbDocumentSchema>;
export const DbDocumentFromJson = Schema.fromJsonString(DbDocumentSchema);

export const DbCreateInputSchema = Schema.Struct({
  data: DbDocumentDataSchema,
  id: Schema.optional(DocumentId),
});
export type DbCreateInput = Schema.Schema.Type<typeof DbCreateInputSchema>;

export const DbCreateRequestSchema = Schema.Struct({
  siteId: SiteId,
  data: DbDocumentDataSchema,
  id: Schema.optional(DocumentId),
});
export type DbCreateRequest = Schema.Schema.Type<typeof DbCreateRequestSchema>;

export const DbUpdateInputSchema = Schema.Struct({
  data: DbDocumentDataSchema,
  expectedVersion: Schema.optional(Schema.Finite),
});
export type DbUpdateInput = Schema.Schema.Type<typeof DbUpdateInputSchema>;

export const DbUpdateRequestSchema = Schema.Struct({
  siteId: SiteId,
  data: DbDocumentDataSchema,
  expectedVersion: Schema.optional(Schema.Finite),
});
export type DbUpdateRequest = Schema.Schema.Type<typeof DbUpdateRequestSchema>;

export const DbCreateResponseSchema = Schema.Struct({
  document: DbDocumentSchema,
});
export type DbCreateResponse = Schema.Schema.Type<typeof DbCreateResponseSchema>;

export const DbGetResponseSchema = Schema.Struct({
  document: DbDocumentSchema,
});
export type DbGetResponse = Schema.Schema.Type<typeof DbGetResponseSchema>;

export const DbUpdateResponseSchema = Schema.Struct({
  document: DbDocumentSchema,
});
export type DbUpdateResponse = Schema.Schema.Type<typeof DbUpdateResponseSchema>;

export const DbDeleteResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
});
export type DbDeleteResponse = Schema.Schema.Type<typeof DbDeleteResponseSchema>;

export const DbDeleteInputSchema = Schema.Struct({
  expectedVersion: Schema.optional(Schema.Finite),
});
export type DbDeleteInput = Schema.Schema.Type<typeof DbDeleteInputSchema>;

export const DbSortBySchema = Schema.Literals(["createdAt", "updatedAt", "id"]);
export type DbSortBy = Schema.Schema.Type<typeof DbSortBySchema>;

export const DbSortDirSchema = Schema.Literals(["asc", "desc"]);
export type DbSortDir = Schema.Schema.Type<typeof DbSortDirSchema>;

export const DbDeleteRequestSchema = Schema.Struct({
  siteId: SiteId,
  expectedVersion: Schema.optional(Schema.Finite),
});
export type DbDeleteRequest = Schema.Schema.Type<typeof DbDeleteRequestSchema>;

export const DbListQuerySchema = Schema.Struct({
  siteId: SiteId,
  limit: Schema.optional(Schema.FiniteFromString),
  cursor: Schema.optional(Schema.String),
  whereField: Schema.optional(Schema.String),
  whereValue: Schema.optional(Schema.String),
  search: Schema.optional(Schema.String),
  sortBy: Schema.optional(DbSortBySchema),
  sortDir: Schema.optional(DbSortDirSchema),
});
export type DbListQuery = Omit<Schema.Schema.Type<typeof DbListQuerySchema>, "siteId">;

export const DbChangeTypeSchema = Schema.Literals(["created", "updated", "deleted"]);
export type DbChangeType = Schema.Schema.Type<typeof DbChangeTypeSchema>;

export const DbChangeEventSchema = Schema.Struct({
  type: DbChangeTypeSchema,
  siteId: SiteId,
  collection: CollectionId,
  id: DocumentId,
  document: Schema.optional(DbDocumentSchema),
  at: Schema.String,
});
export type DbChangeEvent = Schema.Schema.Type<typeof DbChangeEventSchema>;

export const SchemaRowChangeEventSchema = Schema.Struct({
  type: DbChangeTypeSchema,
  siteId: SiteId,
  table: Schema.String,
  id: DocumentId,
  row: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  at: Schema.String,
});
export type SchemaRowChangeEvent = Schema.Schema.Type<typeof SchemaRowChangeEventSchema>;

export const SchemaListQuerySchema = Schema.Struct({
  siteId: SiteId,
  limit: Schema.optional(Schema.FiniteFromString),
  cursor: Schema.optional(Schema.String),
  sortDir: Schema.optional(DbSortDirSchema),
});
export type SchemaListQuery = Omit<Schema.Schema.Type<typeof SchemaListQuerySchema>, "siteId">;

export const SchemaListResponseSchema = Schema.Struct({
  rows: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  nextCursor: Schema.optional(Schema.String),
});
export type SchemaListResponse = Schema.Schema.Type<typeof SchemaListResponseSchema>;

export const DbListResponseSchema = Schema.Struct({
  documents: Schema.Array(DbDocumentSchema),
  nextCursor: Schema.optional(Schema.String),
});
export type DbListResponse = Schema.Schema.Type<typeof DbListResponseSchema>;

export const JobStatusSchema = Schema.Literals(["success", "error"]);
export type JobStatus = Schema.Schema.Type<typeof JobStatusSchema>;

export const JobDefinitionSchema = Schema.Struct({
  id: DocumentId,
  siteId: SiteId,
  name: Schema.String,
  schedule: Schema.String,
  payload: Schema.optional(Schema.Json),
  enabled: Schema.Boolean,
  nextRunAt: Schema.String,
  lastRunAt: Schema.optional(Schema.String),
  lastStatus: Schema.optional(JobStatusSchema),
  lastError: Schema.optional(Schema.String),
  runCount: Schema.Finite,
  version: Schema.Finite,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type JobDefinition = Schema.Schema.Type<typeof JobDefinitionSchema>;

export const JobListResponseSchema = Schema.Struct({
  jobs: Schema.Array(JobDefinitionSchema),
});
export type JobListResponse = Schema.Schema.Type<typeof JobListResponseSchema>;

export const JobResponseSchema = Schema.Struct({
  job: JobDefinitionSchema,
});
export type JobResponse = Schema.Schema.Type<typeof JobResponseSchema>;

export const JobDeleteResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
});
export type JobDeleteResponse = Schema.Schema.Type<typeof JobDeleteResponseSchema>;

export const JobCreateRequestSchema = Schema.Struct({
  siteId: SiteId,
  name: Schema.NonEmptyString,
  schedule: Schema.NonEmptyString,
  payload: Schema.optional(Schema.Json),
  enabled: Schema.optional(Schema.Boolean),
});
export type JobCreateRequest = Schema.Schema.Type<typeof JobCreateRequestSchema>;

export const JobUpdateRequestSchema = Schema.Struct({
  siteId: SiteId,
  name: Schema.optional(Schema.NonEmptyString),
  schedule: Schema.optional(Schema.NonEmptyString),
  payload: Schema.optional(Schema.Json),
  enabled: Schema.optional(Schema.Boolean),
  expectedVersion: Schema.optional(Schema.Finite),
});
export type JobUpdateRequest = Schema.Schema.Type<typeof JobUpdateRequestSchema>;

export const WebhookSendInputSchema = Schema.Struct({
  title: Schema.NonEmptyString,
  message: Schema.NonEmptyString,
  payload: Schema.optional(Schema.Unknown),
});
export type WebhookSendInput = Schema.Schema.Type<typeof WebhookSendInputSchema>;

export const WebhookSendSuccessResponseSchema = Schema.Struct({
  forwarded: Schema.Literal(true),
  externalStatus: Schema.Finite,
  externalBody: Schema.Json,
});
export type WebhookSendSuccessResponse = Schema.Schema.Type<
  typeof WebhookSendSuccessResponseSchema
>;

export const WebhookSendErrorResponseSchema = Schema.Struct({
  forwarded: Schema.Literal(false),
  error: Schema.Json,
});
export type WebhookSendErrorResponse = Schema.Schema.Type<typeof WebhookSendErrorResponseSchema>;

export class DocumentNotFoundError extends Schema.TaggedError<
  DocumentNotFoundError,
  { readonly brand: unique symbol }
>()(
  "DocumentNotFoundError",
  {
    siteId: SiteId,
    collection: CollectionId,
    id: DocumentId,
  },
  { httpApiStatus: 404 },
) {}

export class VersionConflictError extends Schema.TaggedError<
  VersionConflictError,
  { readonly brand: unique symbol }
>()(
  "VersionConflictError",
  {
    id: DocumentId,
    expectedVersion: Schema.Finite,
    actualVersion: Schema.Finite,
  },
  { httpApiStatus: 409 },
) {}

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

export class DbOperationError extends Schema.TaggedError<
  DbOperationError,
  { readonly brand: unique symbol }
>()("DbOperationError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

export class InternalError extends Schema.TaggedError<
  InternalError,
  { readonly brand: unique symbol }
>()("InternalError", { message: Schema.String }, { httpApiStatus: 500 }) {}

export class JobNotFoundError extends Schema.TaggedError<
  JobNotFoundError,
  { readonly brand: unique symbol }
>()("JobNotFoundError", { siteId: SiteId, id: DocumentId }, { httpApiStatus: 404 }) {}

export class JobConflictError extends Schema.TaggedError<
  JobConflictError,
  { readonly brand: unique symbol }
>()(
  "JobConflictError",
  { id: DocumentId, expectedVersion: Schema.Finite, actualVersion: Schema.Finite },
  { httpApiStatus: 409 },
) {}

export class JobInvalidInputError extends Schema.TaggedError<
  JobInvalidInputError,
  { readonly brand: unique symbol }
>()("JobInvalidInputError", { message: Schema.String }, { httpApiStatus: 400 }) {}

export class SchemaRowNotFoundError extends Schema.TaggedError<
  SchemaRowNotFoundError,
  { readonly brand: unique symbol }
>()(
  "SchemaRowNotFoundError",
  { siteId: SiteId, table: Schema.String, id: Schema.String },
  { httpApiStatus: 404 },
) {}

export class SchemaRowConflictError extends Schema.TaggedError<
  SchemaRowConflictError,
  { readonly brand: unique symbol }
>()(
  "SchemaRowConflictError",
  {
    table: Schema.String,
    id: Schema.String,
    expectedVersion: Schema.Finite,
    actualVersion: Schema.Finite,
  },
  { httpApiStatus: 409 },
) {}

export class SchemaMigrationError extends Schema.TaggedError<
  SchemaMigrationError,
  { readonly brand: unique symbol }
>()("SchemaMigrationError", { message: Schema.String }, { httpApiStatus: 400 }) {}

export class SchemaInvalidInputError extends Schema.TaggedError<
  SchemaInvalidInputError,
  { readonly brand: unique symbol }
>()("SchemaInvalidInputError", { message: Schema.String }, { httpApiStatus: 400 }) {}

export class SiteNotFoundError extends Schema.TaggedError<
  SiteNotFoundError,
  { readonly brand: unique symbol }
>()("SiteNotFoundError", {}, { httpApiStatus: 404 }) {}

export class UploadTooLargeError extends Schema.TaggedError<
  UploadTooLargeError,
  { readonly brand: unique symbol }
>()(
  "UploadTooLargeError",
  { maxBytes: Schema.Finite, actualBytes: Schema.Finite },
  { httpApiStatus: 413 },
) {}

export const DbError = Schema.Union([
  DocumentNotFoundError,
  VersionConflictError,
  DbOperationError,
]);
export type DbError = Schema.Schema.Type<typeof DbError>;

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

export const DEFAULT_CONFIG: ForgeConfig = {
  siteId: SiteId.make("my-site"),
  entry: ".",
  apiBaseUrl: "https://media-svr.stingray-goby.ts.net:1234",
  spa: true,
};
