import { Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { type MailApi, MailError, type MailMessage, MailService } from "./service.js";

export class ResendDeliveryError extends Schema.TaggedError<
  ResendDeliveryError,
  { readonly brand: unique symbol }
>()("ResendDeliveryError", {
  message: Schema.String,
  status: Schema.optional(Schema.Finite),
}) {}

export interface ResendClientApi {
  readonly sendEmail: (
    from: string,
    message: MailMessage,
  ) => Effect.Effect<void, ResendDeliveryError>;
}

export class ResendClientService extends Context.Service<ResendClientService, ResendClientApi>()(
  "forge/ResendClientService",
) {}

interface ResendConfig {
  readonly from: string;
  readonly apiKey: Option.Option<Redacted.Redacted<string>>;
}

class ResendConfigService extends Context.Service<ResendConfigService, ResendConfig>()(
  "forge/ResendConfigService",
) {}

const ResendConfigLayer = Layer.effect(
  ResendConfigService,
  Effect.gen(function* () {
    const from = yield* Config.String("MAIL_FROM").pipe(Config.withDefault("forge@localhost"));
    const apiKey = yield* Config.option(Config.Redacted("RESEND_API_KEY"));
    return { from, apiKey };
  }).pipe(Effect.orDie),
);

const RESEND_EMAILS_URL = "https://api.resend.com/emails";

const ResendErrorBody = Schema.Struct({
  message: Schema.String,
});

interface ResendEmailRequest {
  readonly from: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
}

const toResendRequest = (from: string, message: MailMessage): ResendEmailRequest =>
  message.html === undefined
    ? {
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
      }
    : {
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      };

const missingApiKey = (): Effect.Effect<never> =>
  Effect.die(new Error('RESEND_API_KEY is required when MAIL_DRIVER="resend"'));

const makeClient = Effect.gen(function* () {
  const config = yield* ResendConfigService;
  const client = yield* HttpClient.HttpClient;
  const apiKey = yield* Option.match(config.apiKey, {
    onNone: missingApiKey,
    onSome: (key) => (Redacted.value(key).length === 0 ? missingApiKey() : Effect.succeed(key)),
  });

  const sendEmail = Effect.fn("Resend.sendEmail")(
    (from: string, message: MailMessage): Effect.Effect<void, ResendDeliveryError> =>
      Effect.gen(function* () {
        const request = HttpClientRequest.post(RESEND_EMAILS_URL).pipe(
          HttpClientRequest.bearerToken(apiKey),
          HttpClientRequest.bodyJsonUnsafe(toResendRequest(from, message)),
        );
        const response = yield* client
          .execute(request)
          .pipe(Effect.mapError((error) => new ResendDeliveryError({ message: error.message })));

        if (response.status >= 200 && response.status < 300) {
          return;
        }

        const fallbackMessage = `resend request failed with status ${response.status}`;
        const errorBody = yield* HttpClientResponse.schemaBodyJson(ResendErrorBody)(response).pipe(
          Effect.orElseSucceed(() => ({ message: fallbackMessage })),
        );

        return yield* new ResendDeliveryError({
          message: errorBody.message,
          status: response.status,
        });
      }),
  );

  return {
    sendEmail,
  } satisfies ResendClientApi;
});

export const HttpResendClientLayer: Layer.Layer<ResendClientService> = Layer.effect(
  ResendClientService,
  makeClient,
).pipe(Layer.provide([ResendConfigLayer, FetchHttpClient.layer]));

const make = Effect.gen(function* () {
  const config = yield* ResendConfigService;
  const client = yield* ResendClientService;

  const send = Effect.fn("Mail.send")((message: MailMessage): Effect.Effect<void, MailError> =>
    client
      .sendEmail(config.from, message)
      .pipe(Effect.mapError((error) => new MailError({ operation: "send", cause: error }))),
  );

  return {
    send,
  } satisfies MailApi;
});

export const ResendMailLayer = Layer.effect(MailService, make).pipe(
  Layer.provide(ResendConfigLayer),
);
