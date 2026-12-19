import { Effect, Layer } from "effect";
import { type MailApi, type MailError, type MailMessage, MailService } from "./service.js";

const send = (_message: MailMessage): Effect.Effect<void, MailError> => Effect.void;

export const NoopMailLayer: Layer.Layer<MailService> = Layer.succeed(MailService, {
  send,
} satisfies MailApi);
