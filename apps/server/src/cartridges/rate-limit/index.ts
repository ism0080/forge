import { Config, Context, Duration, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { cartridgeFromLayer, withCartridgeLifecycle } from "@ism0080/forge-runtime";
import { CacheRateLimitLayer, RateLimitService } from "./service.js";

export { CacheRateLimitLayer, RateLimitService } from "./service.js";
export type { RateLimitApi, RateLimitDecision } from "./service.js";

export interface RateLimitConfig {
  readonly maxRequests: number;
  readonly window: Duration.Duration;
}

export class RateLimitConfigService extends Context.Service<
  RateLimitConfigService,
  RateLimitConfig
>()("forge/RateLimitConfigService") {}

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

// Keyed by the transport peer address exposed by HttpServerRequest.remoteAddress
// (no untrusted forwarding headers are consulted). Every request without a peer
// address shares the "unknown" bucket, and requests are scoped under site "global".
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
          "global",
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

export const rateLimitCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("rate-limit", RateLimitMiddlewareLayer),
);
