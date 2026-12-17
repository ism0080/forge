/// <reference types="@cloudflare/workers-types" />

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { QueueError, type QueueHandler, type QueueMessage, QueueService } from "@app/runtime";
import { handleQueueBatch, makeCloudflareQueueLayer } from "../src/cartridges/queue.js";

const emptySendMetrics = () => ({
  backlogCount: 0,
  backlogBytes: 0,
  oldestMessageTimestamp: new Date(0),
});

const makeFakeQueue = () => {
  const sent: Array<QueueMessage> = [];
  let failWith: Error | undefined;
  const queue: Queue<QueueMessage> = {
    metrics: async () => emptySendMetrics(),
    send: async (message: QueueMessage) => {
      if (failWith !== undefined) {
        throw failWith;
      }
      sent.push(message);
      return { metadata: { metrics: emptySendMetrics() } };
    },
    sendBatch: async () => ({ metadata: { metrics: emptySendMetrics() } }),
  };
  const failNextSend = (error: Error) => {
    failWith = error;
  };
  return { queue, sent, failNextSend };
};

const makeFakeMessage = (
  body: QueueMessage,
  record: { acked: boolean; retried: boolean },
): Message<QueueMessage> => ({
  id: `msg-${body.topic}`,
  timestamp: new Date(0),
  body,
  attempts: 1,
  ack: () => {
    record.acked = true;
  },
  retry: () => {
    record.retried = true;
  },
});

const makeFakeBatch = (
  entries: ReadonlyArray<{
    readonly body: QueueMessage;
    readonly record: { acked: boolean; retried: boolean };
  }>,
): MessageBatch<QueueMessage> => ({
  messages: entries.map((entry) => makeFakeMessage(entry.body, entry.record)),
  queue: "app-template-queue",
  metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  retryAll: () => undefined,
  ackAll: () => undefined,
});

describe("Cloudflare queue cartridge", () => {
  it.effect("sends enqueued messages to the bound Cloudflare Queue", () =>
    Effect.gen(function* () {
      const fake = makeFakeQueue();
      yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        yield* queue.enqueue("notes.created", { id: "note-1" });
      }).pipe(Effect.provide(makeCloudflareQueueLayer(fake.queue)));

      expect(fake.sent).toHaveLength(1);
      expect(fake.sent[0]?.topic).toBe("notes.created");
      expect(fake.sent[0]?.payload).toEqual({ id: "note-1" });
      expect(fake.sent[0]?.enqueuedAt.length).toBeGreaterThan(0);
    }),
  );

  it.effect("maps send failures to QueueError", () =>
    Effect.gen(function* () {
      const fake = makeFakeQueue();
      fake.failNextSend(new Error("queue unavailable"));
      const error = yield* Effect.gen(function* () {
        const queue = yield* QueueService;
        return yield* Effect.flip(queue.enqueue("notes.created", { id: "note-2" }));
      }).pipe(Effect.provide(makeCloudflareQueueLayer(fake.queue)));

      expect(error).toBeInstanceOf(QueueError);
      expect(error.operation).toBe("enqueue");
      expect(error.topic).toBe("notes.created");
    }),
  );

  it.effect("acks successful and unknown-topic messages and retries failures", () =>
    Effect.gen(function* () {
      const successRecord = { acked: false, retried: false };
      const failureRecord = { acked: false, retried: false };
      const unknownRecord = { acked: false, retried: false };
      const batch = makeFakeBatch([
        {
          body: {
            topic: "success.topic",
            payload: { id: 1 },
            enqueuedAt: "2026-01-01T00:00:00.000Z",
          },
          record: successRecord,
        },
        {
          body: {
            topic: "failure.topic",
            payload: { id: 2 },
            enqueuedAt: "2026-01-01T00:00:00.000Z",
          },
          record: failureRecord,
        },
        {
          body: {
            topic: "unknown.topic",
            payload: { id: 3 },
            enqueuedAt: "2026-01-01T00:00:00.000Z",
          },
          record: unknownRecord,
        },
      ]);
      const handlers = new Map<string, QueueHandler>([
        ["success.topic", () => Effect.void],
        ["failure.topic", () => Effect.fail("handler failed")],
      ]);

      yield* handleQueueBatch(batch, handlers);

      expect(successRecord).toEqual({ acked: true, retried: false });
      expect(failureRecord).toEqual({ acked: false, retried: true });
      expect(unknownRecord).toEqual({ acked: true, retried: false });
    }),
  );

  it.effect("isolates synchronous handler throws and processes later batch messages", () =>
    Effect.gen(function* () {
      const throwingRecord = { acked: false, retried: false };
      const successRecord = { acked: false, retried: false };
      const batch = makeFakeBatch([
        {
          body: {
            topic: "throws.topic",
            payload: { id: 1 },
            enqueuedAt: "2026-01-01T00:00:00.000Z",
          },
          record: throwingRecord,
        },
        {
          body: {
            topic: "success.topic",
            payload: { id: 2 },
            enqueuedAt: "2026-01-01T00:00:00.000Z",
          },
          record: successRecord,
        },
      ]);
      let successHandlerRan = false;
      const handlers = new Map<string, QueueHandler>([
        [
          "throws.topic",
          () => {
            throw new Error("sync handler exploded");
          },
        ],
        [
          "success.topic",
          () => {
            successHandlerRan = true;
            return Effect.void;
          },
        ],
      ]);

      yield* handleQueueBatch(batch, handlers);

      expect(throwingRecord).toEqual({ acked: false, retried: true });
      expect(successRecord).toEqual({ acked: true, retried: false });
      expect(successHandlerRan).toBe(true);
    }),
  );
});
