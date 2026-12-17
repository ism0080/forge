import { Config, Context, Effect, Layer, Option, Predicate, Redacted } from "effect";
import { Headers, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  CF_ACCESS_JWT_HEADER,
  type CfAccessConfig,
  verifyCloudflareAccessJwt,
} from "../services/auth/cloudflare-access.js";
import {
  type AuthUser,
  SESSION_COOKIE_NAME,
  parseCookieHeader,
  verifySessionToken,
} from "../services/auth/session.js";

export interface AuthConfig {
  readonly apiToken: Option.Option<Redacted.Redacted<string>>;
  readonly sessionSecret: Option.Option<Redacted.Redacted<string>>;
  readonly cfAccess: Option.Option<CfAccessConfig>;
}

export interface AuthConfigOptions {
  readonly apiToken?: string | undefined;
  readonly sessionSecret?: string | undefined;
  readonly cfAccessTeamDomain?: string | undefined;
  readonly cfAccessAud?: string | undefined;
}

export const authTokenOption = (
  value: string | undefined,
): Option.Option<Redacted.Redacted<string>> => {
  if (value === undefined) {
    return Option.none();
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? Option.none() : Option.some(Redacted.make(trimmed));
};

const normalizeNonEmpty = (value: string | undefined): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

const buildAuthConfig = (options: AuthConfigOptions): AuthConfig => {
  const teamDomain = normalizeNonEmpty(options.cfAccessTeamDomain);
  const audience = normalizeNonEmpty(options.cfAccessAud);
  const cfAccess =
    teamDomain === undefined || audience === undefined
      ? Option.none()
      : Option.some({ teamDomain, audience });
  return {
    apiToken: authTokenOption(options.apiToken),
    sessionSecret: authTokenOption(options.sessionSecret),
    cfAccess,
  };
};

export class AuthConfigService extends Context.Service<AuthConfigService, AuthConfig>()(
  "app/AuthConfigService",
) {
  static readonly layer = Layer.effect(
    AuthConfigService,
    Effect.gen(function* () {
      const apiToken = yield* Config.String("API_TOKEN").pipe(Config.withDefault(""));
      const sessionSecret = yield* Config.String("SESSION_SECRET").pipe(Config.withDefault(""));
      const cfAccessTeamDomain = yield* Config.String("CF_ACCESS_TEAM_DOMAIN").pipe(
        Config.withDefault(""),
      );
      const cfAccessAud = yield* Config.String("CF_ACCESS_AUD").pipe(Config.withDefault(""));
      return buildAuthConfig({
        apiToken,
        sessionSecret,
        cfAccessTeamDomain,
        cfAccessAud,
      });
    }),
  );
}

export const makeAuthConfigLayer = (
  input?: string | AuthConfigOptions,
): Layer.Layer<AuthConfigService> => {
  const options: AuthConfigOptions =
    input === undefined ? {} : Predicate.isString(input) ? { apiToken: input } : input;
  return Layer.succeed(AuthConfigService, buildAuthConfig(options));
};

const API_PREFIX = "/api";
const MCP_PATH = "/mcp";
const BEARER_PREFIX = "Bearer ";
const TEXT_ENCODER = new TextEncoder();

const requestAuthorization = (request: HttpServerRequest.HttpServerRequest): string | undefined =>
  Option.getOrUndefined(Headers.get(request.headers, "authorization"));

const constantTimeEquals = (left: string, right: string): boolean => {
  const leftBytes = TEXT_ENCODER.encode(left);
  const rightBytes = TEXT_ENCODER.encode(right);
  const maxLength = Math.max(leftBytes.length, rightBytes.length);
  let difference = leftBytes.length ^ rightBytes.length;
  for (let index = 0; index < maxLength; index += 1) {
    const leftByte = leftBytes[index] ?? 0;
    const rightByte = rightBytes[index] ?? 0;
    difference |= leftByte ^ rightByte;
  }
  return difference === 0;
};

const matchesBearerToken = (header: string | undefined, expected: string): boolean => {
  if (header === undefined || !header.startsWith(BEARER_PREFIX)) {
    return false;
  }
  return constantTimeEquals(header.slice(BEARER_PREFIX.length), expected);
};

const resolveTokenUser = (
  config: AuthConfig,
  request: HttpServerRequest.HttpServerRequest,
): Option.Option<AuthUser> => {
  const apiToken = config.apiToken;
  if (Option.isNone(apiToken)) {
    return Option.none();
  }
  const expected = Redacted.value(apiToken.value);
  return matchesBearerToken(requestAuthorization(request), expected)
    ? Option.some({ id: "api-token", provider: "token" })
    : Option.none();
};

export const resolveAuthUser = (
  config: AuthConfig,
  request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<Option.Option<AuthUser>> =>
  Effect.gen(function* () {
    const tokenUser = resolveTokenUser(config, request);
    if (Option.isSome(tokenUser)) {
      return tokenUser;
    }

    const sessionSecret = config.sessionSecret;
    if (Option.isSome(sessionSecret)) {
      const cookieHeader = Option.getOrUndefined(Headers.get(request.headers, "cookie"));
      const token = parseCookieHeader(cookieHeader, SESSION_COOKIE_NAME);
      if (Option.isSome(token)) {
        const sessionUser = yield* verifySessionToken(
          token.value,
          Redacted.value(sessionSecret.value),
        );
        if (Option.isSome(sessionUser)) {
          return sessionUser;
        }
      }
    }

    const cfAccess = config.cfAccess;
    if (Option.isSome(cfAccess)) {
      const assertion = Option.getOrUndefined(Headers.get(request.headers, CF_ACCESS_JWT_HEADER));
      if (assertion !== undefined && assertion.length > 0) {
        const cfUser = yield* verifyCloudflareAccessJwt(assertion, cfAccess.value);
        if (Option.isSome(cfUser)) {
          return cfUser;
        }
      }
    }

    return Option.none();
  });

const isProtectedPath = (pathname: string): boolean =>
  pathname === API_PREFIX ||
  pathname.startsWith(`${API_PREFIX}/`) ||
  pathname === MCP_PATH ||
  pathname.startsWith(`${MCP_PATH}/`);

export const AuthMiddleware = HttpRouter.middleware(
  Effect.gen(function* () {
    const config = yield* AuthConfigService;
    const isOpenMode =
      Option.isNone(config.apiToken) &&
      Option.isNone(config.sessionSecret) &&
      Option.isNone(config.cfAccess);

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ): Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      E,
      R | HttpServerRequest.HttpServerRequest
    > =>
      Effect.gen(function* () {
        if (isOpenMode) {
          return yield* httpEffect;
        }

        const request = yield* HttpServerRequest.HttpServerRequest;
        if (request.method === "OPTIONS") {
          return yield* httpEffect;
        }

        const pathname = new URL(request.url, "http://localhost").pathname;
        if (!isProtectedPath(pathname)) {
          return yield* httpEffect;
        }

        const user = yield* resolveAuthUser(config, request);
        if (Option.isNone(user)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "unauthorized", message: "Unauthorized" },
            { status: 401 },
          );
        }

        return yield* httpEffect;
      });
  }),
  { global: true },
);
