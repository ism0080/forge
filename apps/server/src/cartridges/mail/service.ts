import { Context, Effect, Schema } from "effect";

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
}

export class MailError extends Schema.TaggedError<MailError, { readonly brand: unique symbol }>()(
  "MailError",
  {
    operation: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export interface MailApi {
  readonly send: (message: MailMessage) => Effect.Effect<void, MailError>;
}

export class MailService extends Context.Service<MailService, MailApi>()("forge/MailService") {}
