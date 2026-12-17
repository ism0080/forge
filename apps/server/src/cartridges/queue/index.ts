import { Clock, Effect, Layer, Queue, Schema } from "effect";
import {
  cartridgeFromLayer,
  QueueError,
  type QueueHandler,
  type QueueMessage,
  QueueService,
  withCartridgeLifecycle,
} from "@app/runtime";

export {
  NoopQueueLayer,
  QueueError,
  QueueService,
  type QueueApi,
  type QueueHandler,
  type QueueMessage,
} from "@app/runtime";

export const DEFAULT_IN_PROCESS_QUEUE_CAPACITY = 1024;

export interface InProcessQueueOptions {
  readonly capacity?: number | undefined;
}

const makeInProcessQueue = (handlers: ReadonlyMap<string, QueueHandler>, capacity: number) =>
  Effect.gen(function* () {
    // Backlog memory is bounded by `capacity` (default 1024 messages), so
    // producers apply backpressure when the worker falls behind. On scope
    // close the worker fiber is interrupted and the queue is shut down,
    // discarding buffered messages.
    const queue = yield* Queue.bounded<QueueMessage>(capacity);

    yield* Effect.forkScoped(
      Effect.gen(function* () {
        for (;;) {
          const message = yield* Queue.take(queue);
          const handler = handlers.get(message.topic);
          if (handler === undefined) {
            yield* Effect.logWarning("queue.unknown_topic", { topic: message.topic });
            continue;
          }
          yield* Effect.suspend(() => handler(message)).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("queue.handler_failed", {
                topic: message.topic,
                cause,
              }),
            ),
          );
        }
      }),
    );

    yield* Effect.addFinalizer(() => Effect.as(Queue.shutdown(queue), undefined));

    const enqueue = (topic: string, payload: Schema.Json): Effect.Effect<void, QueueError> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const message: QueueMessage = {
          topic,
          payload,
          enqueuedAt: new Date(now).toISOString(),
        };
        const offered = yield* Queue.offer(queue, message);
        if (!offered) {
          return yield* new QueueError({
            operation: "enqueue",
            topic,
            cause: new Error("Queue is not accepting messages"),
          });
        }
      });

    return { enqueue };
  });

export const makeInProcessQueueLayer = (
  handlers: ReadonlyMap<string, QueueHandler> = new Map(),
  options: InProcessQueueOptions = {},
): Layer.Layer<QueueService> => {
  const capacity = options.capacity ?? DEFAULT_IN_PROCESS_QUEUE_CAPACITY;
  return Layer.effect(QueueService, makeInProcessQueue(handlers, capacity));
};

export const queueCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("queue", makeInProcessQueueLayer()),
);
