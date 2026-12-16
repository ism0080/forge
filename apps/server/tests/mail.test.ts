import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import * as TestConsole from "effect/testing/TestConsole";
import {
  MailConsoleLayer,
  MailError,
  type MailMessage,
  mailCartridge,
  MailService,
  ResendClientService,
  ResendDeliveryError,
  ResendMailLayer,
} from "../src/cartridges/mail/index.js";

describe("mail", () => {
  it.effect("logs messages sent through MailConsoleLayer", () =>
    Effect.gen(function* () {
      const mail = yield* MailService;
      yield* mail.send({
        to: "recipient@example.com",
        subject: "Hello from Forge",
        text: "Body",
      });

      const logs = yield* TestConsole.logLines;
      const lines = logs.map((line) => String(line));

      expect(lines.some((line) => line.includes("recipient@example.com"))).toBe(true);
      expect(lines.some((line) => line.includes("Hello from Forge"))).toBe(true);
    }).pipe(Effect.provide(Layer.merge(MailConsoleLayer, TestConsole.layer))),
  );

  it.effect("surfaces a MailError from a failing MailService", () =>
    Effect.gen(function* () {
      const mail = yield* MailService;
      const error = yield* mail
        .send({ to: "recipient@example.com", subject: "Failure", text: "Body" })
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(MailError);
      expect(error._tag).toBe("MailError");
      expect(error.operation).toBe("send");
      expect(error.cause).toBeInstanceOf(Error);
    }).pipe(
      Effect.provide(
        Layer.succeed(MailService, {
          send: () => Effect.fail(new MailError({ operation: "send", cause: new Error("boom") })),
        }),
      ),
    ),
  );

  it.effect("sends through ResendMailLayer with the configured from and message fields", () =>
    Effect.gen(function* () {
      const sent: Array<{ readonly from: string; readonly message: MailMessage }> = [];
      const fakeResendLayer = Layer.succeed(ResendClientService, {
        sendEmail: (from, message) =>
          Effect.sync(() => {
            sent.push({ from, message });
          }),
      });

      yield* Effect.gen(function* () {
        const mail = yield* MailService;
        yield* mail.send({
          to: "recipient@example.com",
          subject: "Resend subject",
          text: "Body",
        });
      }).pipe(Effect.provide(ResendMailLayer.pipe(Layer.provide(fakeResendLayer))));

      expect(sent).toHaveLength(1);
      expect(sent[0]?.from).toBe("forge@localhost");
      expect(sent[0]?.message.to).toBe("recipient@example.com");
      expect(sent[0]?.message.subject).toBe("Resend subject");
      expect(sent[0]?.message.text).toBe("Body");
      expect(sent[0]?.message.html).toBeUndefined();
      expect(Object.hasOwn(sent[0]?.message ?? {}, "html")).toBe(false);
    }),
  );

  it.effect("maps a ResendDeliveryError from the client to a MailError", () =>
    Effect.gen(function* () {
      const mail = yield* MailService;
      const error = yield* mail
        .send({ to: "recipient@example.com", subject: "Failure", text: "Body" })
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(MailError);
      expect(error._tag).toBe("MailError");
      expect(error.operation).toBe("send");
      expect(error.cause).toBeInstanceOf(ResendDeliveryError);
    }).pipe(
      Effect.provide(
        ResendMailLayer.pipe(
          Layer.provide(
            Layer.succeed(ResendClientService, {
              sendEmail: () =>
                Effect.fail(new ResendDeliveryError({ message: "provider rejected", status: 422 })),
            }),
          ),
        ),
      ),
    ),
  );

  it("selects the mail cartridge name", () => {
    expect(mailCartridge.name).toBe("mail");
  });
});
