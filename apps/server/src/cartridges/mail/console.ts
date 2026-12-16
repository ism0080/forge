import { Config, Context, Effect, Layer } from "effect";
import { type MailApi, type MailError, type MailMessage, MailService } from "./service.js";

interface MailConsoleConfig {
  readonly from: string;
}

class MailConsoleConfigService extends Context.Service<
  MailConsoleConfigService,
  MailConsoleConfig
>()("forge/MailConsoleConfigService") {}

const MailConsoleConfigLayer = Layer.effect(
  MailConsoleConfigService,
  Effect.gen(function* () {
    const from = yield* Config.String("MAIL_FROM").pipe(Config.withDefault("forge@localhost"));
    return { from };
  }),
);

const make = Effect.gen(function* () {
  const config = yield* MailConsoleConfigService;

  const send = Effect.fn("Mail.send")((message: MailMessage): Effect.Effect<void, MailError> =>
    Effect.log(`mail to=${message.to} from=${config.from} subject="${message.subject}"`),
  );

  return {
    send,
  } satisfies MailApi;
});

export const MailConsoleLayer = Layer.effect(MailService, make).pipe(
  Layer.provide(MailConsoleConfigLayer),
);
