import { Context, Duration, Effect, Option } from "effect";

export interface CacheApi {
  readonly get: (key: string) => Effect.Effect<Option.Option<string>>;
  readonly set: (key: string, value: string, ttl: Duration.Input) => Effect.Effect<void>;
  readonly delete: (key: string) => Effect.Effect<void>;
  readonly clear: Effect.Effect<void>;
}

export class CacheService extends Context.Service<CacheService, CacheApi>()("app/CacheService") {}
