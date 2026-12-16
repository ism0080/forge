import {
  DbOperationError,
  DocumentId,
  JobConflictError,
  JobInvalidInputError,
  JobNotFoundError,
  SiteId,
} from "@ism0080/forge-core";
import type { JobDefinition } from "@ism0080/forge-core";
import { Context, Effect, Schema } from "effect";

type JobPayload = Schema.Schema.Type<typeof Schema.Json>;

export { JobConflictError, JobInvalidInputError, JobNotFoundError };

export type JobError =
  | JobNotFoundError
  | JobConflictError
  | JobInvalidInputError
  | DbOperationError;

export interface JobCreateInput {
  readonly name: string;
  readonly schedule: string;
  readonly payload?: JobPayload;
  readonly enabled?: boolean;
}

export interface JobUpdateInput {
  readonly name?: string;
  readonly schedule?: string;
  readonly payload?: JobPayload;
  readonly enabled?: boolean;
  readonly expectedVersion?: number;
}

export interface JobsApi {
  readonly listJobs: (
    siteId: SiteId,
  ) => Effect.Effect<ReadonlyArray<JobDefinition>, DbOperationError>;
  readonly getJob: (
    siteId: SiteId,
    id: DocumentId,
  ) => Effect.Effect<JobDefinition, JobNotFoundError | DbOperationError>;
  readonly createJob: (
    siteId: SiteId,
    input: JobCreateInput,
  ) => Effect.Effect<JobDefinition, JobInvalidInputError | DbOperationError>;
  readonly updateJob: (
    siteId: SiteId,
    id: DocumentId,
    input: JobUpdateInput,
  ) => Effect.Effect<JobDefinition, JobError>;
  readonly deleteJob: (
    siteId: SiteId,
    id: DocumentId,
    expectedVersion?: number,
  ) => Effect.Effect<void, JobError>;
  readonly runJob: (siteId: SiteId, id: DocumentId) => Effect.Effect<JobDefinition, JobError>;
  readonly runDue: (nowMs: number) => Effect.Effect<number, DbOperationError>;
}

export class JobsService extends Context.Service<JobsService, JobsApi>()("forge/JobsService") {}
