import { Config, Effect, Layer } from "effect";
import { cartridgeFromLayer, withCartridgeLifecycle } from "@ism0080/forge-runtime";
import { MailConsoleLayer } from "./console.js";
import { HttpResendClientLayer, ResendMailLayer } from "./resend.js";

export { type MailApi, MailError, type MailMessage, MailService } from "./service.js";
export { MailConsoleLayer } from "./console.js";
export {
  HttpResendClientLayer,
  type ResendClientApi,
  ResendClientService,
  ResendDeliveryError,
  ResendMailLayer,
} from "./resend.js";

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
