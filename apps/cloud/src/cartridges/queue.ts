/// <reference types="@cloudflare/workers-types" />

import {
  type Cartridge,
  cartridgeFromLayer,
  NoopQueueLayer,
  QueueError,
  type QueueHandler,
  type QueueMessage,
  QueueService,
} from "@app/runtime";
import { Clock, Effect, Exit, Layer, Schema } from "effect";
import type { AppWorkerEnv } from "../env.js";

export {
  NoopQueueLayer,
  QueueError,
  QueueService,
  type QueueApi,
  type QueueHandler,
  type QueueMessage,
} from "@app/runtime";

export const makeCloudflareQueue = (queue: Queue<QueueMessage>) => {
  const enqueue = (topic: string, payload: Schema.Json): Effect.Effect<void, QueueError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const message: QueueMessage = {
        topic,
        payload,
        enqueuedAt: new Date(now).toISOString(),
      };
      yield* Effect.tryPromise({
        try: () => queue.send(message),
        catch: (cause) => new QueueError({ operation: "enqueue", topic, cause }),
      });
    });

  return { enqueue };
};

export const makeCloudflareQueueLayer = (queue: Queue<QueueMessage>): Layer.Layer<QueueService> =>
  Layer.sync(QueueService, () => makeCloudflareQueue(queue));

export const cloudflareQueueLayer = makeCloudflareQueueLayer;

export const queueCartridge = (env: AppWorkerEnv): Cartridge<QueueService> =>
  cartridgeFromLayer(
    "queue",
    env.QUEUE === undefined ? NoopQueueLayer : cloudflareQueueLayer(env.QUEUE),
  );

export const handleQueueBatch = (
  batch: MessageBatch<QueueMessage>,
  handlers: ReadonlyMap<string, QueueHandler>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const message of batch.messages) {
      const handler = handlers.get(message.body.topic);
      if (handler === undefined) {
        yield* Effect.logWarning("queue.unknown_topic", { topic: message.body.topic });
        message.ack();
        continue;
      }

      const exit = yield* Effect.exit(Effect.suspend(() => handler(message.body)));
      if (Exit.isSuccess(exit)) {
        message.ack();
        continue;
      }

      yield* Effect.logError("queue.handler_failed", {
        topic: message.body.topic,
        cause: exit.cause,
      });
      message.retry();
    }
  });
