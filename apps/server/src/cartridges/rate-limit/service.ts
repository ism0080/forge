import { Clock, Context, Duration, Effect, Layer, Option } from "effect";
import { CacheService } from "../cache/index.js";

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterMillis: number;
}

export interface RateLimitApi {
  readonly check: (
    siteId: string,
    bucket: string,
    limit: number,
    window: Duration.Input,
  ) => Effect.Effect<RateLimitDecision>;
}

export class RateLimitService extends Context.Service<RateLimitService, RateLimitApi>()(
  "forge/RateLimitService",
) {}

const parseCount = (stored: Option.Option<string>): number => {
  const raw = Option.getOrNull(stored);
  if (raw === null) {
    return 0;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
};

const make = Effect.gen(function* () {
  const cache = yield* CacheService;

  // Fixed-window counter: there is no atomic check-then-set across fibers, so
  // concurrent requests can overshoot the limit slightly. Acceptable for abuse
  // mitigation where the goal is damping traffic rather than exact accounting.
  const check = Effect.fn("RateLimit.check")(
    (
      siteId: string,
      bucket: string,
      limit: number,
      window: Duration.Input,
    ): Effect.Effect<RateLimitDecision> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const windowMs = Duration.toMillis(window);
        const windowIndex = Math.floor(now / windowMs);
        const cacheKey = `rate-limit:${bucket}:${windowIndex}`;

        const count = parseCount(yield* cache.get(siteId, cacheKey));
        if (count >= limit) {
          return {
            allowed: false,
            remaining: 0,
            retryAfterMillis: windowMs - (now - windowIndex * windowMs),
          };
        }

        yield* cache.set(siteId, cacheKey, String(count + 1), window);
        return {
          allowed: true,
          remaining: limit - count - 1,
          retryAfterMillis: 0,
        };
      }),
  );

  return { check } satisfies RateLimitApi;
});

export const CacheRateLimitLayer = Layer.effect(RateLimitService, make);
