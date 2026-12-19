/// <reference types="@cloudflare/workers-types" />

import type { QueueMessage } from "@app/runtime";

export interface AppWorkerEnv {
  readonly ASSETS: Fetcher;
  readonly DB: D1Database;
  readonly STORAGE: R2Bucket;
  readonly CACHE?: KVNamespace;
  readonly QUEUE?: Queue<QueueMessage>;
  readonly API_TOKEN?: string;
  readonly SESSION_SECRET?: string;
  readonly CF_ACCESS_TEAM_DOMAIN?: string;
  readonly CF_ACCESS_AUD?: string;
  readonly LOG_LEVEL?: string;
  readonly LOG_FORMAT?: string;
}
