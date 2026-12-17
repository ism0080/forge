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
  readonly migrations?: string;
  readonly assetsDirectory?: string;
  readonly apiToken?: string;
  readonly logLevel?: string;
  readonly logFormat?: string;
  readonly forceDestroy?: boolean;
}

export interface WorkerEnvResources<Database, Bucket, Cache> {
  readonly database: Database;
  readonly bucket: Bucket;
  readonly cache: Cache;
}

export interface WorkerEnvOptions {
  readonly apiToken?: string | undefined;
  readonly logLevel?: string | undefined;
  readonly logFormat?: string | undefined;
}

const DEFAULT_STACK_NAME = APP_CONFIG.cloud.stack;
const DEFAULT_WORKER_NAME = APP_CONFIG.cloud.workerName;
const DEFAULT_BUCKET_NAME = APP_CONFIG.cloud.bucketName;
const DEFAULT_DATABASE_NAME = APP_CONFIG.cloud.databaseName;
const DEFAULT_KV_NAMESPACE_NAME = APP_CONFIG.cloud.kvNamespaceName;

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

export const buildWorkerEnv = <Database, Bucket, Cache>(
  resources: WorkerEnvResources<Database, Bucket, Cache>,
  options: WorkerEnvOptions = {},
) => {
  const base = { DB: resources.database, STORAGE: resources.bucket, CACHE: resources.cache };
  const withApiToken =
    options.apiToken === undefined ? base : { ...base, API_TOKEN: options.apiToken };
  const logLevel = normalizeOptionalValue(options.logLevel);
  const logFormat = normalizeOptionalValue(options.logFormat);
  const withLogLevel =
    logLevel === undefined ? withApiToken : { ...withApiToken, LOG_LEVEL: logLevel };
  return logFormat === undefined ? withLogLevel : { ...withLogLevel, LOG_FORMAT: logFormat };
};

const resolveConfig = (config: AppCloudConfig) => {
  const stackName = config.stack ?? DEFAULT_STACK_NAME;
  const bucketName = config.bucketName ?? DEFAULT_BUCKET_NAME;
  const databaseName = config.databaseName ?? DEFAULT_DATABASE_NAME;
  const kvNamespaceName = config.kvNamespaceName ?? DEFAULT_KV_NAMESPACE_NAME;
  const workerName = config.workerName ?? DEFAULT_WORKER_NAME;
  const migrations = config.migrations ?? defaultMigrations();
  const assetsDirectory = config.assetsDirectory ?? defaultAssetsDirectory();
  const apiToken = config.apiToken ?? process.env.API_TOKEN;
  const logLevel = normalizeOptionalValue(config.logLevel ?? process.env.LOG_LEVEL);
  const logFormat = normalizeOptionalValue(config.logFormat ?? process.env.LOG_FORMAT);
  const forceDestroy = config.forceDestroy ?? false;
  const workerMain = defaultWorkerMain();
  return {
    stackName,
    bucketName,
    databaseName,
    kvNamespaceName,
    workerName,
    migrations,
    assetsDirectory,
    apiToken,
    logLevel,
    logFormat,
    forceDestroy,
    workerMain,
  };
};

export const AppStack = (config: AppCloudConfig = {}) => {
  const resolved = resolveConfig(config);

  return Alchemy.Stack(
    resolved.stackName,
    {
      providers: Cloudflare.providers(),
      state: Cloudflare.state(),
    },
    Effect.gen(function* () {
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

      const workerEnv = buildWorkerEnv(
        { database, bucket, cache },
        {
          apiToken: resolved.apiToken,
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

      return {
        bucket,
        database,
        cache,
        worker,
      };
    }),
  );
};

export default AppStack();
