import { Clock, Effect, Option, Schema } from "effect";
import { WebCrypto } from "effect/crypto";
import {
  base64UrlEncodeBytes,
  base64UrlEncodeText,
  base64UrlToBytes,
  base64UrlToText,
  textToBytes,
} from "./encoding.js";

export const SESSION_COOKIE_NAME = "app_session";
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export interface AuthUser {
  readonly id: string;
  readonly email?: string;
  readonly provider: "token" | "session" | "cloudflare-access";
}

const SessionPayloadSchema = Schema.Struct({
  sub: Schema.String,
  email: Schema.optional(Schema.String),
  exp: Schema.Finite,
});

const SessionPayloadFromJson = Schema.fromJsonString(SessionPayloadSchema);
const encodeSessionPayload = Schema.encodeSync(SessionPayloadFromJson);
const decodeSessionPayload = Schema.decodeUnknownOption(SessionPayloadFromJson);

const decodeBase64UrlBytes = (
  value: string,
): Effect.Effect<Option.Option<Uint8Array<ArrayBuffer>>> =>
  Effect.try({
    try: () => base64UrlToBytes(value),
    catch: () => "invalid_base64" as const,
  }).pipe(Effect.option);

const decodeBase64UrlText = (value: string): Effect.Effect<Option.Option<string>> =>
  Effect.try({
    try: () => base64UrlToText(value),
    catch: () => "invalid_base64" as const,
  }).pipe(Effect.option);

export const createSessionToken = (
  user: { readonly id: string; readonly email?: string },
  secret: string,
  ttlSeconds: number = DEFAULT_SESSION_TTL_SECONDS,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const exp = Math.floor(now / 1000) + ttlSeconds;
    const payload =
      user.email === undefined ? { sub: user.id, exp } : { sub: user.id, email: user.email, exp };
    const payloadJson = encodeSessionPayload(payload);
    const payloadBytes = textToBytes(payloadJson);
    const payloadB64Url = base64UrlEncodeText(payloadJson);
    const webCrypto = yield* WebCrypto.WebCrypto;
    const key = yield* Effect.promise(() =>
      webCrypto.subtle.importKey(
        "raw",
        textToBytes(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      ),
    );
    const signature = yield* Effect.promise(() => webCrypto.subtle.sign("HMAC", key, payloadBytes));
    return `${payloadB64Url}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
  });

export const verifySessionToken = (
  token: string,
  secret: string,
): Effect.Effect<Option.Option<AuthUser>> =>
  Effect.gen(function* () {
    if (secret.length === 0) {
      return Option.none();
    }
    const parts = token.split(".");
    if (parts.length !== 2) {
      return Option.none();
    }
    const payloadPart = parts[0];
    const signaturePart = parts[1];
    if (
      payloadPart === undefined ||
      payloadPart.length === 0 ||
      signaturePart === undefined ||
      signaturePart.length === 0
    ) {
      return Option.none();
    }

    const payloadBytesOption = yield* decodeBase64UrlBytes(payloadPart);
    if (Option.isNone(payloadBytesOption)) {
      return Option.none();
    }
    const signatureBytesOption = yield* decodeBase64UrlBytes(signaturePart);
    if (Option.isNone(signatureBytesOption)) {
      return Option.none();
    }

    const webCrypto = yield* WebCrypto.WebCrypto;
    const key = yield* Effect.promise(() =>
      webCrypto.subtle.importKey(
        "raw",
        textToBytes(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["verify"],
      ),
    );
    const valid = yield* Effect.promise(() =>
      webCrypto.subtle.verify("HMAC", key, signatureBytesOption.value, payloadBytesOption.value),
    );
    if (!valid) {
      return Option.none();
    }

    const payloadJsonOption = yield* decodeBase64UrlText(payloadPart);
    if (Option.isNone(payloadJsonOption)) {
      return Option.none();
    }
    const payloadOption = decodeSessionPayload(payloadJsonOption.value);
    if (Option.isNone(payloadOption)) {
      return Option.none();
    }

    const payload = payloadOption.value;
    if (payload.sub.length === 0) {
      return Option.none();
    }
    const now = yield* Clock.currentTimeMillis;
    const nowSeconds = Math.floor(now / 1000);
    if (payload.exp <= nowSeconds) {
      return Option.none();
    }

    const user: AuthUser =
      payload.email === undefined
        ? { id: payload.sub, provider: "session" }
        : { id: payload.sub, email: payload.email, provider: "session" };
    return Option.some(user);
  });

export const parseCookieHeader = (
  header: string | undefined,
  name: string,
): Option.Option<string> => {
  if (header === undefined) {
    return Option.none();
  }
  for (const rawPart of header.split(";")) {
    const part = rawPart.trim();
    if (part.length === 0) {
      continue;
    }
    const separatorIndex = part.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }
    const cookieName = part.slice(0, separatorIndex).trim();
    if (cookieName === name) {
      return Option.some(part.slice(separatorIndex + 1).trim());
    }
  }
  return Option.none();
};

export const formatSessionCookie = (
  token: string,
  options: { readonly maxAgeSeconds?: number; readonly secure?: boolean } = {},
): string => {
  const maxAge = options.maxAgeSeconds ?? DEFAULT_SESSION_TTL_SECONDS;
  const attributes = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAge}`,
  ];
  if (options.secure === true) {
    attributes.push("Secure");
  }
  return attributes.join("; ");
};

export const clearSessionCookie = (secure = false): string => {
  const attributes = [`${SESSION_COOKIE_NAME}=`, "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=0"];
  if (secure) {
    attributes.push("Secure");
  }
  return attributes.join("; ");
};
