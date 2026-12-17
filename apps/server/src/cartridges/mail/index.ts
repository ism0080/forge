import { Config, Effect, Layer } from "effect";
import {
  cartridgeFromLayer,
  HttpResendClientLayer,
  MailConsoleLayer,
  ResendMailLayer,
  withCartridgeLifecycle,
} from "@app/runtime";

export {
  HttpResendClientLayer,
  type MailApi,
  MailConsoleLayer,
  MailError,
  type MailMessage,
  MailService,
  type ResendClientApi,
  ResendClientService,
  ResendDeliveryError,
  ResendMailLayer,
} from "@app/runtime";

const MailDriverLayer = Layer.unwrap(
  Effect.gen(function* () {
    const driver = yield* Config.String("MAIL_DRIVER").pipe(Config.withDefault("console"));

    if (driver === "console") {
      return MailConsoleLayer;
    }
    if (driver === "resend") {
      return ResendMailLayer.pipe(Layer.provide(HttpResendClientLayer));
    }

    return yield* Effect.die(
      new Error(`Unknown MAIL_DRIVER "${driver}": expected "console" or "resend"`),
    );
  }),
);

export const mailCartridge = withCartridgeLifecycle(cartridgeFromLayer("mail", MailDriverLayer));
