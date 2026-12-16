import { Config, Effect, Layer } from "effect";
import * as ByteSize from "effect/ByteSize";
import { HttpIncomingMessage } from "effect/http";
import { cartridgeFromLayer, DEFAULT_UPLOAD_MAX_BYTES } from "@ism0080/forge-runtime";

export const RequestBodyLimitLive = Layer.effect(
  HttpIncomingMessage.MaxBodySize,
  Config.Number("UPLOAD_MAX_BYTES").pipe(
    Config.withDefault(DEFAULT_UPLOAD_MAX_BYTES),
    Effect.map((bytes) => ByteSize.bytes(bytes)),
  ),
);

export const RequestBodyLimitCartridge = cartridgeFromLayer(
  "request-body-limit",
  RequestBodyLimitLive,
);

export {
  CacheRateLimitLayer,
  RateLimitConfigLayer,
  RateLimitConfigService,
  RateLimitMiddleware,
  RateLimitMiddlewareLayer,
  RateLimitService,
  rateLimitCartridge,
} from "../rate-limit/index.js";
export type { RateLimitApi, RateLimitConfig, RateLimitDecision } from "../rate-limit/index.js";
