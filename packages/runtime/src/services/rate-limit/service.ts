import { Clock, Config, Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { CacheService } from "../cache/service.js";

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterMillis: number;
}

export interface RateLimitApi {
  readonly check: (
    bucket: string,
    limit: number,
    window: Duration.Input,
  ) => Effect.Effect<RateLimitDecision>;
}

export class RateLimitService extends Context.Service<RateLimitService, RateLimitApi>()(
  "app/RateLimitService",
) {}

export interface RateLimitConfig {
  readonly maxRequests: number;
  readonly window: Duration.Duration;
}

export class RateLimitConfigService extends Context.Service<
  RateLimitConfigService,
  RateLimitConfig
>()("app/RateLimitConfigService") {}

export const RateLimitConfigLayer = Layer.effect(
  RateLimitConfigService,
  Effect.gen(function* () {
    const maxRequests = yield* Config.Number("RATE_LIMIT_MAX_REQUESTS").pipe(
      Config.withDefault(600),
    );
    const windowMs = yield* Config.Number("RATE_LIMIT_WINDOW_MS").pipe(Config.withDefault(60_000));
    return { maxRequests, window: Duration.millis(windowMs) } satisfies RateLimitConfig;
  }),
);

const RateLimitCounterSchema = Schema.Struct({
  count: Schema.Finite,
  windowIndex: Schema.Finite,
});

const RateLimitCounterFromJson = Schema.fromJsonString(RateLimitCounterSchema);
const decodeRateLimitCounter = Schema.decodeUnknownOption(RateLimitCounterFromJson);
const encodeRateLimitCounter = Schema.encodeSync(RateLimitCounterFromJson);

const parseCount = (stored: Option.Option<string>, windowIndex: number): number => {
  if (Option.isNone(stored)) {
    return 0;
  }
  const decoded = decodeRateLimitCounter(stored.value);
  if (Option.isNone(decoded)) {
    return 0;
  }
  const { count, windowIndex: storedWindowIndex } = decoded.value;
  if (storedWindowIndex !== windowIndex || !Number.isSafeInteger(count) || count < 0) {
    return 0;
  }
  return count;
};

const make = Effect.gen(function* () {
  const cache = yield* CacheService;

  // Fixed-window counter: there is no atomic check-then-set across fibers, so
  // concurrent requests can overshoot the limit slightly. Acceptable for abuse
  // mitigation where the goal is damping traffic rather than exact accounting.
  const check = Effect.fn("RateLimit.check")(
    (bucket: string, limit: number, window: Duration.Input): Effect.Effect<RateLimitDecision> =>
      Effect.gen(function* () {
        const windowMs = Duration.toMillis(window);
        if (!Number.isFinite(windowMs) || windowMs <= 0) {
          return {
            allowed: true,
            remaining: Math.max(0, limit),
            retryAfterMillis: 0,
          };
        }

        const now = yield* Clock.currentTimeMillis;
        const windowIndex = Math.floor(now / windowMs);
        const cacheKey = `rate-limit:${bucket}`;

        const count = parseCount(yield* cache.get(cacheKey), windowIndex);
        if (count >= limit) {
          return {
            allowed: false,
            remaining: 0,
            retryAfterMillis: Math.max(0, windowMs - (now - windowIndex * windowMs)),
          };
        }

        yield* cache.set(
          cacheKey,
          encodeRateLimitCounter({ count: count + 1, windowIndex }),
          window,
        );
        return {
          allowed: true,
          remaining: Math.max(0, limit - count - 1),
          retryAfterMillis: 0,
        };
      }),
  );

  return { check } satisfies RateLimitApi;
});

export const CacheRateLimitLayer = Layer.effect(RateLimitService, make);

// Keyed by the transport peer address exposed by HttpServerRequest.remoteAddress
// (no untrusted forwarding headers are consulted). Every request without a peer
// address shares the "unknown" bucket.
export const RateLimitMiddleware = HttpRouter.middleware(
  Effect.gen(function* () {
    const rateLimit = yield* RateLimitService;
    const config = yield* RateLimitConfigService;

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ): Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      E,
      R | HttpServerRequest.HttpServerRequest
    > =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const clientAddress = Option.getOrElse(request.remoteAddress, () => "unknown");
        const decision = yield* rateLimit.check(
          `http:${clientAddress}`,
          config.maxRequests,
          config.window,
        );

        if (!decision.allowed) {
          const retryAfterSeconds = Math.max(1, Math.ceil(decision.retryAfterMillis / 1000));
          return HttpServerResponse.text("Too Many Requests", {
            status: 429,
            headers: { "retry-after": String(retryAfterSeconds) },
          });
        }

        return yield* httpEffect;
      });
  }),
  { global: true },
);

export const RateLimitMiddlewareLayer = RateLimitMiddleware.pipe(
  Layer.provide(CacheRateLimitLayer),
);
