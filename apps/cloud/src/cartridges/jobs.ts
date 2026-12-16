import {
  DbOperationError,
  DocumentId,
  JobConflictError,
  JobDefinitionSchema,
  JobInvalidInputError,
  JobNotFoundError,
  SiteId,
} from "@ism0080/forge-core";
import type { JobDefinition } from "@ism0080/forge-core";
import { Effect, Layer, Schema } from "effect";
import type { Mutable } from "effect/Types";
import {
  type JobCreateInput,
  type JobError,
  type JobsApi,
  JobsService,
  type JobUpdateInput,
  nextCronRunFromExpression,
  WebhookForwardingService,
  DbClockLayer,
  DbClockService,
  randomId,
} from "@ism0080/forge-runtime";

type JobPayload = Schema.Schema.Type<typeof Schema.Json>;

const JobPayloadFromJson = Schema.fromJsonString(Schema.Json);

const JobRowSchema = Schema.Struct({
  id: Schema.String,
  site_id: Schema.String,
  name: Schema.String,
  schedule: Schema.String,
  payload: Schema.NullOr(Schema.String),
  enabled: Schema.Number,
  next_run_at: Schema.Number,
  last_run_at: Schema.NullOr(Schema.Number),
  last_status: Schema.NullOr(Schema.String),
  last_error: Schema.NullOr(Schema.String),
  run_count: Schema.Number,
  version: Schema.Number,
  created_at: Schema.String,
  updated_at: Schema.String,
});

type JobRow = Schema.Schema.Type<typeof JobRowSchema>;

const JobRowsSchema = Schema.Array(JobRowSchema);
const JobIdRowSchema = Schema.Struct({ id: Schema.String });

interface JobDefinitionInput {
  id: string;
  siteId: string;
  name: string;
  schedule: string;
  payload?: JobPayload;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt?: string;
  lastStatus?: string;
  lastError?: string;
  runCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const SELECT_JOB_SQL = "SELECT * FROM _forge_jobs WHERE id = ? AND site_id = ?";
const SELECT_JOB_BY_NAME_SQL = "SELECT id FROM _forge_jobs WHERE site_id = ? AND name = ?";
const SELECT_JOBS_SQL = "SELECT * FROM _forge_jobs WHERE site_id = ? ORDER BY name ASC";
const SELECT_DUE_JOBS_SQL =
  "SELECT * FROM _forge_jobs WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at ASC";

const runStatement = <A>(
  operation: string,
  run: () => Promise<A>,
): Effect.Effect<A, DbOperationError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new DbOperationError({ operation, cause }),
  });

const encodePayload = (payload: JobPayload): string =>
  Schema.encodeSync(JobPayloadFromJson)(payload);

const makeJobs = (db: D1Database) =>
  Effect.gen(function* () {
    const clock = yield* DbClockService;
    const forwarder = yield* WebhookForwardingService;

    const parseJob = (row: JobRow): Effect.Effect<JobDefinition, DbOperationError> =>
      Effect.gen(function* () {
        const payloadJson = row.payload;
        const payload =
          payloadJson === null
            ? undefined
            : yield* Effect.try({
                try: () => Schema.decodeUnknownSync(JobPayloadFromJson)(payloadJson),
                catch: (cause) => new DbOperationError({ operation: "parseJobPayload", cause }),
              });
        const definition: Mutable<JobDefinitionInput> = {
          id: row.id,
          siteId: row.site_id,
          name: row.name,
          schedule: row.schedule,
          enabled: row.enabled === 1,
          nextRunAt: new Date(row.next_run_at).toISOString(),
          runCount: row.run_count,
          version: row.version,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
        if (payload !== undefined) definition.payload = payload;
        if (row.last_run_at !== null) {
          definition.lastRunAt = new Date(row.last_run_at).toISOString();
        }
        if (row.last_status !== null) definition.lastStatus = row.last_status;
        if (row.last_error !== null) definition.lastError = row.last_error;
        return yield* Schema.decodeUnknownEffect(JobDefinitionSchema)(definition).pipe(
          Effect.mapError((cause) => new DbOperationError({ operation: "parseJob", cause })),
        );
      });

    const readJobRow = (
      siteId: SiteId,
      id: DocumentId,
    ): Effect.Effect<JobRow | undefined, DbOperationError> =>
      runStatement("getJob", async () => {
        const raw = await db.prepare(SELECT_JOB_SQL).bind(id, siteId).first<JobRow>();
        if (raw === null) {
          return undefined;
        }
        return Schema.decodeUnknownSync(JobRowSchema)(raw);
      });

    const readJobIdRow = (
      siteId: SiteId,
      name: string,
    ): Effect.Effect<{ readonly id: string } | undefined, DbOperationError> =>
      runStatement("findJobByName", async () => {
        const raw = await db
          .prepare(SELECT_JOB_BY_NAME_SQL)
          .bind(siteId, name)
          .first<{ readonly id: string }>();
        if (raw === null) {
          return undefined;
        }
        return Schema.decodeUnknownSync(JobIdRowSchema)(raw);
      });

    const reschedule = (
      expression: string,
      nowMs: number,
    ): Effect.Effect<number, JobInvalidInputError> =>
      nextCronRunFromExpression(expression, nowMs).pipe(
        Effect.mapError((error) => new JobInvalidInputError({ message: error.message })),
      );

    const listJobs = Effect.fn("Jobs.listJobs")(
      (siteId: SiteId): Effect.Effect<ReadonlyArray<JobDefinition>, DbOperationError> =>
        Effect.gen(function* () {
          const rows = yield* runStatement("listJobs", async () => {
            const result = await db.prepare(SELECT_JOBS_SQL).bind(siteId).all<JobRow>();
            return Schema.decodeUnknownSync(JobRowsSchema)(result.results);
          });
          return yield* Effect.forEach(rows, parseJob);
        }),
    );

    const getJob = Effect.fn("Jobs.getJob")(
      (
        siteId: SiteId,
        id: DocumentId,
      ): Effect.Effect<JobDefinition, JobNotFoundError | DbOperationError> =>
        Effect.gen(function* () {
          const row = yield* readJobRow(siteId, id);
          if (row === undefined) {
            return yield* new JobNotFoundError({ siteId, id });
          }
          return yield* parseJob(row);
        }),
    );

    const createJob = Effect.fn("Jobs.createJob")(
      (
        siteId: SiteId,
        input: JobCreateInput,
      ): Effect.Effect<JobDefinition, JobInvalidInputError | DbOperationError> =>
        Effect.gen(function* () {
          const existing = yield* readJobIdRow(siteId, input.name);
          if (existing !== undefined) {
            return yield* new JobInvalidInputError({
              message: `job name "${input.name}" already exists`,
            });
          }
          const nowMs = yield* clock.currentTimeMs;
          const nextRunAt = yield* reschedule(input.schedule, nowMs);
          const id = DocumentId.make(yield* randomId);
          const createdAt = new Date(nowMs).toISOString();
          const enabled = input.enabled ?? true;
          yield* runStatement("createJob", async () => {
            await db
              .prepare(
                `INSERT INTO _forge_jobs
                   (id, site_id, name, schedule, payload, enabled, next_run_at, run_count, version, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
              )
              .bind(
                id,
                siteId,
                input.name,
                input.schedule,
                input.payload === undefined ? null : encodePayload(input.payload),
                enabled ? 1 : 0,
                nextRunAt,
                createdAt,
                createdAt,
              )
              .run();
          });
          const row = yield* readJobRow(siteId, id);
          if (row === undefined) {
            return yield* new DbOperationError({ operation: "createJob", cause: "job missing" });
          }
          return yield* parseJob(row);
        }),
    );

    const resolveUpdate = (
      siteId: SiteId,
      existing: JobRow,
      input: JobUpdateInput,
      nowMs: number,
    ): Effect.Effect<
      {
        readonly name: string;
        readonly schedule: string;
        readonly payload: string | null;
        readonly enabled: number;
        readonly nextRunAt: number;
      },
      JobInvalidInputError | DbOperationError
    > =>
      Effect.gen(function* () {
        const name = input.name ?? existing.name;
        const schedule = input.schedule ?? existing.schedule;
        const enabled = input.enabled ?? existing.enabled === 1;

        if (input.name !== undefined && input.name !== existing.name) {
          const clash = yield* readJobIdRow(siteId, input.name);
          if (clash !== undefined) {
            return yield* new JobInvalidInputError({
              message: `job name "${input.name}" already exists`,
            });
          }
        }

        let nextRunAt = existing.next_run_at;
        if (input.schedule !== undefined || (input.enabled === true && existing.enabled === 0)) {
          nextRunAt = yield* reschedule(schedule, nowMs);
        }

        return {
          name,
          schedule,
          payload: input.payload === undefined ? existing.payload : encodePayload(input.payload),
          enabled: enabled ? 1 : 0,
          nextRunAt,
        };
      });

    const updateJob = Effect.fn("Jobs.updateJob")(
      (
        siteId: SiteId,
        id: DocumentId,
        input: JobUpdateInput,
      ): Effect.Effect<JobDefinition, JobError> =>
        Effect.gen(function* () {
          const existing = yield* readJobRow(siteId, id);
          if (existing === undefined) {
            return yield* new JobNotFoundError({ siteId, id });
          }
          if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
            return yield* new JobConflictError({
              id,
              expectedVersion: input.expectedVersion,
              actualVersion: existing.version,
            });
          }
          const nowMs = yield* clock.currentTimeMs;
          const resolved = yield* resolveUpdate(siteId, existing, input, nowMs);
          const updatedAt = new Date(nowMs).toISOString();
          yield* runStatement("updateJob", async () => {
            await db
              .prepare(
                `UPDATE _forge_jobs
                   SET name = ?, schedule = ?, payload = ?, enabled = ?, next_run_at = ?,
                       version = version + 1, updated_at = ?
                 WHERE id = ? AND site_id = ?`,
              )
              .bind(
                resolved.name,
                resolved.schedule,
                resolved.payload,
                resolved.enabled,
                resolved.nextRunAt,
                updatedAt,
                id,
                siteId,
              )
              .run();
          });
          const row = yield* readJobRow(siteId, id);
          if (row === undefined) {
            return yield* new DbOperationError({ operation: "updateJob", cause: "job missing" });
          }
          return yield* parseJob(row);
        }),
    );

    const deleteJob = Effect.fn("Jobs.deleteJob")(
      (siteId: SiteId, id: DocumentId, expectedVersion?: number): Effect.Effect<void, JobError> =>
        Effect.gen(function* () {
          const existing = yield* readJobRow(siteId, id);
          if (existing === undefined) {
            return yield* new JobNotFoundError({ siteId, id });
          }
          if (expectedVersion !== undefined && existing.version !== expectedVersion) {
            return yield* new JobConflictError({
              id,
              expectedVersion,
              actualVersion: existing.version,
            });
          }
          yield* runStatement("deleteJob", async () => {
            await db
              .prepare("DELETE FROM _forge_jobs WHERE id = ? AND site_id = ?")
              .bind(id, siteId)
              .run();
          });
        }),
    );

    const executeRow = (row: JobRow, nowMs: number): Effect.Effect<boolean, DbOperationError> =>
      Effect.gen(function* () {
        const job = yield* parseJob(row);
        const outcome = yield* forwarder.forward(job);
        const nextRunAt = yield* reschedule(job.schedule, nowMs).pipe(
          Effect.mapError(
            (error) => new DbOperationError({ operation: "rescheduleJob", cause: error }),
          ),
        );
        const at = new Date(nowMs).toISOString();
        yield* runStatement("recordJobRun", async () => {
          await db
            .prepare(
              `UPDATE _forge_jobs
                 SET last_run_at = ?, last_status = ?, last_error = ?, run_count = run_count + 1,
                     next_run_at = ?, version = version + 1, updated_at = ?
               WHERE id = ? AND site_id = ?`,
            )
            .bind(
              nowMs,
              outcome.ok ? "success" : "error",
              outcome.error ?? null,
              nextRunAt,
              at,
              row.id,
              row.site_id,
            )
            .run();
        });
        return outcome.ok;
      });

    const runJob = Effect.fn("Jobs.runJob")(
      (siteId: SiteId, id: DocumentId): Effect.Effect<JobDefinition, JobError> =>
        Effect.gen(function* () {
          const existing = yield* readJobRow(siteId, id);
          if (existing === undefined) {
            return yield* new JobNotFoundError({ siteId, id });
          }
          const nowMs = yield* clock.currentTimeMs;
          yield* executeRow(existing, nowMs);
          const row = yield* readJobRow(siteId, id);
          if (row === undefined) {
            return yield* new JobNotFoundError({ siteId, id });
          }
          return yield* parseJob(row);
        }),
    );

    const runDue = Effect.fn("Jobs.runDue")(
      (nowMs: number): Effect.Effect<number, DbOperationError> =>
        Effect.gen(function* () {
          const rows = yield* runStatement("listDueJobs", async () => {
            const result = await db.prepare(SELECT_DUE_JOBS_SQL).bind(nowMs).all<JobRow>();
            return Schema.decodeUnknownSync(JobRowsSchema)(result.results);
          });
          let processed = 0;
          for (const row of rows) {
            yield* executeRow(row, nowMs);
            processed += 1;
          }
          return processed;
        }),
    );

    return {
      listJobs,
      getJob,
      createJob,
      updateJob,
      deleteJob,
      runJob,
      runDue,
    } satisfies JobsApi;
  });

export const makeD1JobsLayer = (
  db: D1Database,
): Layer.Layer<JobsService, never, WebhookForwardingService> =>
  Layer.effect(JobsService, makeJobs(db)).pipe(Layer.provide(DbClockLayer));
