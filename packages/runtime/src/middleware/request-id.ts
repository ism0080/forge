import { Clock, Effect, Option } from "effect";
import { SecureRandom } from "effect/crypto";
import { Headers, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

export const REQUEST_ID_HEADER = "x-request-id";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

const resolveRequestId = (request: HttpServerRequest.HttpServerRequest): string => {
  const incoming = Headers.get(request.headers, REQUEST_ID_HEADER);
  if (Option.isSome(incoming) && REQUEST_ID_PATTERN.test(incoming.value)) {
    return incoming.value;
  }
  // SecureRandom draws from WebCrypto, which is available in Node and Workers.
  return SecureRandom.uuidV4Unsafe();
};

const logRequest = (
  status: number,
  annotations: {
    readonly requestId: string;
    readonly method: string;
    readonly path: string;
    readonly status: number;
    readonly durationMs: number;
  },
): Effect.Effect<void> => {
  if (status >= 500) {
    return Effect.annotateLogs(Effect.logError("http.request"), annotations);
  }
  if (status >= 400) {
    return Effect.annotateLogs(Effect.logWarning("http.request"), annotations);
  }
  return Effect.annotateLogs(Effect.logInfo("http.request"), annotations);
};

export const RequestIdMiddleware = HttpRouter.middleware(
  Effect.succeed(
    <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ): Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      E,
      R | HttpServerRequest.HttpServerRequest
    > =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const pathname = new URL(request.url, "http://localhost").pathname;
        const requestId = resolveRequestId(request);
        const method = request.method;
        const startedAt = yield* Clock.currentTimeMillis;

        const annotations = { requestId, method, path: pathname };
        return yield* Effect.gen(function* () {
          const observed = httpEffect.pipe(
            Effect.tapCause((cause) =>
              Effect.gen(function* () {
                const finishedAt = yield* Clock.currentTimeMillis;
                const durationMs = Math.max(0, finishedAt - startedAt);
                yield* Effect.annotateLogs(Effect.logError("http.request", cause), {
                  requestId,
                  method,
                  path: pathname,
                  durationMs,
                });
              }),
            ),
          );
          const response = yield* observed;
          const finishedAt = yield* Clock.currentTimeMillis;
          const durationMs = Math.max(0, finishedAt - startedAt);
          const withRequestId = HttpServerResponse.setHeader(
            response,
            REQUEST_ID_HEADER,
            requestId,
          );

          yield* logRequest(withRequestId.status, {
            requestId,
            method,
            path: pathname,
            status: withRequestId.status,
            durationMs,
          });

          return withRequestId;
        }).pipe(Effect.annotateLogs(annotations));
      }),
  ),
  { global: true },
);
