import { Context, Effect, Layer, Schema } from "effect";

export interface QueueMessage {
  readonly topic: string;
  readonly payload: Schema.Json;
  readonly enqueuedAt: string;
}

export class QueueError extends Schema.TaggedError<QueueError, { readonly brand: unique symbol }>()(
  "QueueError",
  {
    operation: Schema.String,
    topic: Schema.String,
    cause: Schema.Defect(),
  },
) {}

export type QueueHandler = (message: QueueMessage) => Effect.Effect<void, unknown>;

export interface QueueApi {
  readonly enqueue: (topic: string, payload: Schema.Json) => Effect.Effect<void, QueueError>;
}

export class QueueService extends Context.Service<QueueService, QueueApi>()("app/QueueService") {}

export const NoopQueueLayer: Layer.Layer<QueueService> = Layer.succeed(QueueService, {
  enqueue: (topic, payload) =>
    Effect.logInfo("queue.noop", {
      topic,
      payload,
    }),
});
