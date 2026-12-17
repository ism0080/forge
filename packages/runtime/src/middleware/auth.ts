import { Config, Context, Effect, Layer, Option, Redacted } from "effect";
import { Headers, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

export interface AuthConfig {
  readonly apiToken: Option.Option<Redacted.Redacted<string>>;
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

export class AuthConfigService extends Context.Service<AuthConfigService, AuthConfig>()(
  "app/AuthConfigService",
) {
  static readonly layer = Layer.effect(
    AuthConfigService,
    Config.String("API_TOKEN").pipe(
      Config.withDefault(""),
      Config.map((value): AuthConfig => ({ apiToken: authTokenOption(value) })),
    ),
  );
}

export const makeAuthConfigLayer = (token: string | undefined): Layer.Layer<AuthConfigService> =>
  Layer.succeed(AuthConfigService, { apiToken: authTokenOption(token) });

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

export const AuthMiddleware = HttpRouter.middleware(
  Effect.gen(function* () {
    const config = yield* AuthConfigService;

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ): Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      E,
      R | HttpServerRequest.HttpServerRequest
    > =>
      Effect.gen(function* () {
        if (Option.isNone(config.apiToken)) {
          return yield* httpEffect;
        }

        const request = yield* HttpServerRequest.HttpServerRequest;
        if (request.method === "OPTIONS") {
          return yield* httpEffect;
        }

        const pathname = new URL(request.url, "http://localhost").pathname;
        const isProtectedPath =
          pathname === API_PREFIX ||
          pathname.startsWith(`${API_PREFIX}/`) ||
          pathname === MCP_PATH ||
          pathname.startsWith(`${MCP_PATH}/`);
        if (!isProtectedPath) {
          return yield* httpEffect;
        }

        const expected = Redacted.value(config.apiToken.value);
        if (!matchesBearerToken(requestAuthorization(request), expected)) {
          return HttpServerResponse.jsonUnsafe(
            { error: "unauthorized", message: "Missing or invalid bearer token" },
            { status: 401 },
          );
        }

        return yield* httpEffect;
      });
  }),
  { global: true },
);
