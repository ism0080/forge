import { cartridgeFromLayer, RateLimitMiddlewareLayer, withCartridgeLifecycle } from "@app/runtime";

export {
  CacheRateLimitLayer,
  RateLimitConfigLayer,
  RateLimitConfigService,
  RateLimitMiddleware,
  RateLimitMiddlewareLayer,
  RateLimitService,
} from "@app/runtime";
export type { RateLimitApi, RateLimitConfig, RateLimitDecision } from "@app/runtime";

export const rateLimitCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("rate-limit", RateLimitMiddlewareLayer),
);
