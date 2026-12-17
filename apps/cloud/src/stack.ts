import path from "node:path";
import { fileURLToPath } from "node:url";
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { APP_CONFIG } from "@app/core";
import * as Effect from "effect/Effect";

export interface AppCloudConfig {
  readonly stack?: string;
  readonly stage?: string;
  readonly workerName?: string;
  readonly bucketName?: string;
  readonly databaseName?: string;
  readonly kvNamespaceName?: string;
  readonly queueName?: string;
  readonly migrations?: string;
  readonly assetsDirectory?: string;
  readonly apiToken?: string;
  readonly sessionSecret?: string;
  readonly cfAccessTeamDomain?: string;
  readonly cfAccessAud?: string;
  readonly logLevel?: string;
  readonly logFormat?: string;
  readonly forceDestroy?: boolean;
}

export interface WorkerEnvResources<Database, Bucket, Cache, QueueResource> {
  readonly database: Database;
  readonly bucket: Bucket;
  readonly cache: Cache;
  readonly queue: QueueResource;
}

export interface WorkerEnvOptions {
  readonly apiToken?: string | undefined;
  readonly sessionSecret?: string | undefined;
  readonly cfAccessTeamDomain?: string | undefined;
  readonly cfAccessAud?: string | undefined;
  readonly logLevel?: string | undefined;
  readonly logFormat?: string | undefined;
}

const DEFAULT_STACK_NAME = APP_CONFIG.cloud.stack;
const DEFAULT_WORKER_NAME = APP_CONFIG.cloud.workerName;
const DEFAULT_BUCKET_NAME = APP_CONFIG.cloud.bucketName;
const DEFAULT_DATABASE_NAME = APP_CONFIG.cloud.databaseName;
const DEFAULT_KV_NAMESPACE_NAME = APP_CONFIG.cloud.kvNamespaceName;
const DEFAULT_QUEUE_NAME = APP_CONFIG.cloud.queueName;

const moduleExtension = (moduleUrl: string): string =>
  new URL(moduleUrl).pathname.endsWith(".ts") ? ".ts" : ".js";

const relativeToCwd = (url: URL): string => {
  const relative = path.relative(process.cwd(), fileURLToPath(url.href)).replaceAll("\\", "/");
  return relative.startsWith(".") ? relative : `./${relative}`;
};

const defaultWorkerMain = (): string =>
  relativeToCwd(new URL(`./worker.${moduleExtension(import.meta.url)}`, import.meta.url));

const defaultMigrations = (): string =>
  relativeToCwd(new URL("../../../packages/db/migrations", import.meta.url));

const defaultAssetsDirectory = (): string =>
  relativeToCwd(new URL("../../web/dist", import.meta.url));

const normalizeOptionalValue = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    return undefined;
  }
  return trimmed;
};

export const buildWorkerEnv = <Database, Bucket, Cache, QueueResource>(
  resources: WorkerEnvResources<Database, Bucket, Cache, QueueResource>,
  options: WorkerEnvOptions = {},
) => {
  const base = {
    DB: resources.database,
    STORAGE: resources.bucket,
    CACHE: resources.cache,
    QUEUE: resources.queue,
  };
  const withApiToken =
    options.apiToken === undefined ? base : { ...base, API_TOKEN: options.apiToken };
  const sessionSecret = normalizeOptionalValue(options.sessionSecret);
  const withSessionSecret =
    sessionSecret === undefined ? withApiToken : { ...withApiToken, SESSION_SECRET: sessionSecret };
  const cfAccessTeamDomain = normalizeOptionalValue(options.cfAccessTeamDomain);
  const withCfAccessTeamDomain =
    cfAccessTeamDomain === undefined
      ? withSessionSecret
      : { ...withSessionSecret, CF_ACCESS_TEAM_DOMAIN: cfAccessTeamDomain };
  const cfAccessAud = normalizeOptionalValue(options.cfAccessAud);
  const withCfAccessAud =
    cfAccessAud === undefined
      ? withCfAccessTeamDomain
      : { ...withCfAccessTeamDomain, CF_ACCESS_AUD: cfAccessAud };
  const logLevel = normalizeOptionalValue(options.logLevel);
  const logFormat = normalizeOptionalValue(options.logFormat);
  const withLogLevel =
    logLevel === undefined ? withCfAccessAud : { ...withCfAccessAud, LOG_LEVEL: logLevel };
  return logFormat === undefined ? withLogLevel : { ...withLogLevel, LOG_FORMAT: logFormat };
};

const resolveConfig = (config: AppCloudConfig) => {
  const stackName = config.stack ?? DEFAULT_STACK_NAME;
  const bucketName = config.bucketName ?? DEFAULT_BUCKET_NAME;
  const databaseName = config.databaseName ?? DEFAULT_DATABASE_NAME;
  const kvNamespaceName = config.kvNamespaceName ?? DEFAULT_KV_NAMESPACE_NAME;
  const queueName = config.queueName ?? DEFAULT_QUEUE_NAME;
  const workerName = config.workerName ?? DEFAULT_WORKER_NAME;
  const migrations = config.migrations ?? defaultMigrations();
  const assetsDirectory = config.assetsDirectory ?? defaultAssetsDirectory();
  const apiToken = config.apiToken ?? process.env.API_TOKEN;
  const sessionSecret = normalizeOptionalValue(config.sessionSecret ?? process.env.SESSION_SECRET);
  const cfAccessTeamDomain = normalizeOptionalValue(
    config.cfAccessTeamDomain ?? process.env.CF_ACCESS_TEAM_DOMAIN,
  );
  const cfAccessAud = normalizeOptionalValue(config.cfAccessAud ?? process.env.CF_ACCESS_AUD);
  const logLevel = normalizeOptionalValue(config.logLevel ?? process.env.LOG_LEVEL);
  const logFormat = normalizeOptionalValue(config.logFormat ?? process.env.LOG_FORMAT);
  const forceDestroy = config.forceDestroy ?? false;
  const workerMain = defaultWorkerMain();
  return {
    stackName,
    bucketName,
    databaseName,
    kvNamespaceName,
    queueName,
    workerName,
    migrations,
    assetsDirectory,
    apiToken,
    sessionSecret,
    cfAccessTeamDomain,
    cfAccessAud,
    logLevel,
    logFormat,
    forceDestroy,
    workerMain,
  };
};

const QUEUE_CONSUMER_LOGICAL_ID = `${APP_CONFIG.cloud.workerName}-queue-consumer`;

export const makeAppStackResources = (config: AppCloudConfig = {}) => {
  const resolved = resolveConfig(config);

  return Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.Bucket(APP_CONFIG.cloud.bucketName, {
      name: resolved.bucketName,
      forceDestroy: resolved.forceDestroy,
    });

    const database = yield* Cloudflare.D1.Database(APP_CONFIG.cloud.databaseName, {
      name: resolved.databaseName,
      migrations: resolved.migrations,
    });

    const cache = yield* Cloudflare.KV.Namespace(APP_CONFIG.cloud.kvNamespaceName, {
      title: resolved.kvNamespaceName,
    });

    const queue = yield* Cloudflare.Queues.Queue(APP_CONFIG.cloud.queueName, {
      name: resolved.queueName,
    });

    const workerEnv = buildWorkerEnv(
      { database, bucket, cache, queue },
      {
        apiToken: resolved.apiToken,
        sessionSecret: resolved.sessionSecret,
        cfAccessTeamDomain: resolved.cfAccessTeamDomain,
        cfAccessAud: resolved.cfAccessAud,
        logLevel: resolved.logLevel,
        logFormat: resolved.logFormat,
      },
    );

    const worker = yield* Cloudflare.Worker(APP_CONFIG.cloud.workerName, {
      name: resolved.workerName,
      main: resolved.workerMain,
      assets: resolved.assetsDirectory,
      env: workerEnv,
    });

    const consumer = yield* Cloudflare.Queues.Consumer(QUEUE_CONSUMER_LOGICAL_ID, {
      queueId: queue.queueId,
      scriptName: worker.workerName,
    });

    return {
      bucket,
      database,
      cache,
      queue,
      consumer,
      worker,
    };
  });
};

export const AppStack = (config: AppCloudConfig = {}) => {
  const resolved = resolveConfig(config);

  return Alchemy.Stack(
    resolved.stackName,
    {
      providers: Cloudflare.providers(),
      state: Cloudflare.state(),
    },
    makeAppStackResources(config),
  );
};

export default AppStack();
