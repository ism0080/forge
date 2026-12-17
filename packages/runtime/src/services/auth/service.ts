import { UnauthorizedError } from "@app/core";
import { Context, Effect, Layer, Option } from "effect";
import type { HttpServerRequest } from "effect/http";
import { AuthConfigService, type AuthConfig, resolveAuthUser } from "../../middleware/auth.js";
import type { AuthUser } from "./session.js";

export type { AuthUser } from "./session.js";

export interface AuthApi {
  readonly resolveUser: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<Option.Option<AuthUser>>;
  readonly requireUser: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<AuthUser, UnauthorizedError>;
}

export class AuthService extends Context.Service<AuthService, AuthApi>()("app/AuthService") {}

const makeAuthService = (config: AuthConfig): AuthApi => {
  const resolveUser = (
    request: HttpServerRequest.HttpServerRequest,
  ): Effect.Effect<Option.Option<AuthUser>> => resolveAuthUser(config, request);

  const requireUser = (
    request: HttpServerRequest.HttpServerRequest,
  ): Effect.Effect<AuthUser, UnauthorizedError> =>
    Effect.gen(function* () {
      const user = yield* resolveUser(request);
      if (Option.isSome(user)) {
        return user.value;
      }
      return yield* new UnauthorizedError({ message: "Unauthorized" });
    });

  return { resolveUser, requireUser };
};

export const AuthServiceLive: Layer.Layer<AuthService, never, AuthConfigService> = Layer.effect(
  AuthService,
  Effect.map(AuthConfigService, (config) => makeAuthService(config)),
);
