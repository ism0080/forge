import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Logger, References, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { REQUEST_ID_HEADER, RequestIdMiddleware } from "../src/middleware/request-id.js";

const CapturedAnnotationsSchema = Schema.Struct({
  requestId: Schema.optional(Schema.String),
  method: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
  durationMs: Schema.optional(Schema.Finite),
});

type CapturedAnnotations = Schema.Schema.Type<typeof CapturedAnnotationsSchema>;

const decodeCapturedAnnotations = Schema.decodeUnknownSync(CapturedAnnotationsSchema);

interface CapturedLog {
  readonly level: string;
  readonly messages: ReadonlyArray<string>;
  readonly annotations: CapturedAnnotations;
}

const makeLogCapture = () => {
  const logs: Array<CapturedLog> = [];
  const logger = Logger.make((options) => {
    const parts = Array.isArray(options.message) ? options.message : [options.message];
    logs.push({
      level: String(options.logLevel),
      messages: parts.map((part) => String(part)),
      annotations: decodeCapturedAnnotations(
        options.fiber.getRef(References.CurrentLogAnnotations),
      ),
    });
  });
  return { logs, layer: Logger.layer([logger]) };
};

const makeRoutes = () =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      yield* router.add("GET", "/fail", Effect.fail("boom"));
      yield* router.add("GET", "/defect", Effect.die("boom-defect"));
      yield* router.add("GET", "/ok", HttpServerResponse.text("ok"));
    }),
  );

describe("RequestIdMiddleware", () => {
  it.effect(
    "logs structured errors with requestId and durationMs for failed and defective handlers",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const capture = makeLogCapture();
          const app = Layer.mergeAll(makeRoutes(), RequestIdMiddleware, capture.layer);
          const { handler } = yield* Effect.acquireRelease(
            Effect.sync(() => HttpRouter.toWebHandler(app, { disableLogger: true })),
            ({ dispose }) => Effect.promise(() => dispose()),
          );

          for (const [path, requestId] of [
            ["/fail", "req-fail"],
            ["/defect", "req-defect"],
          ] as const) {
            const response = yield* Effect.promise(() =>
              handler(
                new Request(`http://app.test${path}`, {
                  headers: { [REQUEST_ID_HEADER]: requestId },
                }),
              ),
            );
            expect(response.status).toBe(500);

            const errorLog = capture.logs.find(
              (log) =>
                log.level === "Error" &&
                log.messages[0] === "http.request" &&
                log.annotations.requestId === requestId,
            );
            expect(errorLog).toBeDefined();
            expect(errorLog?.annotations.method).toBe("GET");
            expect(errorLog?.annotations.path).toBe(path);
            expect(errorLog?.annotations.durationMs ?? -1).toBeGreaterThanOrEqual(0);
          }
        }),
      ),
  );
});
