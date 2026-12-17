import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Layer, Logger, Ref, Scope } from "effect";
import { QueueService, type QueueHandler, type QueueMessage } from "@app/runtime";
import { makeInProcessQueueLayer, queueCartridge } from "../src/cartridges/index.js";

const makeLogCapture = () => {
  const logs: Array<{ readonly level: string; readonly message: string }> = [];
  const logger = Logger.make((options) => {
    const parts = Array.isArray(options.message) ? options.message : [options.message];
    logs.push({
      level: String(options.logLevel),
      message: String(parts[0]),
    });
  });
  return { logs, layer: Logger.layer([logger]) };
};

describe("in-process queue cartridge", () => {
  it.effect("dispatches enqueued messages to handlers asynchronously", () =>
    Effect.gen(function* () {
      const handled = yield* Deferred.make<void>();
      const seen = yield* Ref.make<Array<QueueMessage>>([]);
      const handlers = new Map<string, QueueHandler>([
        [
          "notes.created",
          (message) =>
            Effect.gen(function* () {
              yield* Ref.update(seen, (current) => [...current, message]);
              yield* Deferred.succeed(handled, undefined);
            }),
        ],
      ]);

      yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        yield* queue.enqueue("notes.created", { id: "note-1" });
        yield* Deferred.await(handled);
      }).pipe(Effect.provide(makeInProcessQueueLayer(handlers)));

      const messages = yield* Ref.get(seen);
      expect(messages).toHaveLength(1);
      expect(messages[0]?.topic).toBe("notes.created");
      expect(messages[0]?.payload).toEqual({ id: "note-1" });
      expect(messages[0]?.enqueuedAt.length).toBeGreaterThan(0);
    }),
  );

  it.effect("logs handler failures and keeps processing later messages", () =>
    Effect.gen(function* () {
      const capture = makeLogCapture();
      const processed = yield* Deferred.make<void>();
      const seen = yield* Ref.make<Array<string>>([]);
      const handlers = new Map<string, QueueHandler>([
        ["failing.topic", () => Effect.fail("handler exploded")],
        [
          "next.topic",
          (message) =>
            Effect.gen(function* () {
              yield* Ref.update(seen, (current) => [...current, message.topic]);
              yield* Deferred.succeed(processed, undefined);
            }),
        ],
      ]);

      yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        yield* queue.enqueue("failing.topic", { attempt: 1 });
        yield* queue.enqueue("next.topic", { attempt: 2 });
        yield* Deferred.await(processed);
      }).pipe(Effect.provide(makeInProcessQueueLayer(handlers).pipe(Layer.provide(capture.layer))));

      expect(yield* Ref.get(seen)).toEqual(["next.topic"]);
      const failureLog = capture.logs.find(
        (log) => log.level === "Error" && log.message === "queue.handler_failed",
      );
      expect(failureLog).toBeDefined();
    }),
  );

  it.effect("isolates synchronous handler throws and keeps processing later messages", () =>
    Effect.gen(function* () {
      const capture = makeLogCapture();
      const processed = yield* Deferred.make<void>();
      const seen = yield* Ref.make<Array<string>>([]);
      const handlers = new Map<string, QueueHandler>([
        [
          "throws.topic",
          () => {
            throw new Error("sync handler exploded");
          },
        ],
        [
          "after.topic",
          (message) =>
            Effect.gen(function* () {
              yield* Ref.update(seen, (current) => [...current, message.topic]);
              yield* Deferred.succeed(processed, undefined);
            }),
        ],
      ]);

      yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        yield* queue.enqueue("throws.topic", { attempt: 1 });
        yield* queue.enqueue("after.topic", { attempt: 2 });
        yield* Deferred.await(processed);
      }).pipe(Effect.provide(makeInProcessQueueLayer(handlers).pipe(Layer.provide(capture.layer))));

      expect(yield* Ref.get(seen)).toEqual(["after.topic"]);
      const failureLog = capture.logs.find(
        (log) => log.level === "Error" && log.message === "queue.handler_failed",
      );
      expect(failureLog).toBeDefined();
    }),
  );

  it.effect("logs unknown topics without stopping the worker", () =>
    Effect.gen(function* () {
      const capture = makeLogCapture();
      const processed = yield* Deferred.make<void>();
      const handlers = new Map<string, QueueHandler>([
        ["known.topic", () => Deferred.succeed(processed, undefined).pipe(Effect.as(undefined))],
      ]);

      yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        yield* queue.enqueue("unknown.topic", { value: true });
        yield* queue.enqueue("known.topic", { value: false });
        yield* Deferred.await(processed);
      }).pipe(Effect.provide(makeInProcessQueueLayer(handlers).pipe(Layer.provide(capture.layer))));

      const warningLog = capture.logs.find(
        (log) => log.level === "Warn" && log.message === "queue.unknown_topic",
      );
      expect(warningLog).toBeDefined();
    }),
  );

  it.effect("shuts down the queue cleanly when the layer scope closes", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make("sequential");
      yield* Layer.buildWithScope(makeInProcessQueueLayer(), scope);
      const closed = yield* Effect.exit(Scope.close(scope, Exit.void));
      expect(Exit.isSuccess(closed)).toBe(true);
      expect(queueCartridge.name).toBe("queue");
    }),
  );
});
