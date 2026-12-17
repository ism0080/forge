import { Clock, Effect, Option, Schema } from "effect";
import { WebCrypto } from "effect/crypto";
import { HttpClient } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { base64UrlToBytes, base64UrlToText, textToBytes } from "./encoding.js";
import type { AuthUser } from "./session.js";

export const CF_ACCESS_JWT_HEADER = "cf-access-jwt-assertion";

export interface CfAccessConfig {
  readonly teamDomain: string;
  readonly audience: string;
}

export type JwksFetcher = (certsUrl: string) => Effect.Effect<string, unknown>;

const JwtHeaderSchema = Schema.Struct({
  alg: Schema.Literal("RS256"),
  kid: Schema.String,
});

const JwtHeaderFromJson = Schema.fromJsonString(JwtHeaderSchema);
const decodeJwtHeader = Schema.decodeUnknownOption(JwtHeaderFromJson);

const JwkSchema = Schema.Struct({
  kid: Schema.String,
  kty: Schema.String,
  n: Schema.optional(Schema.String),
  e: Schema.optional(Schema.String),
});

const JwksSchema = Schema.Struct({
  keys: Schema.Array(JwkSchema),
});

const JwksFromJson = Schema.fromJsonString(JwksSchema);
const decodeJwks = Schema.decodeUnknownOption(JwksFromJson);

const TEAM_DOMAIN_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

const ClaimsSchema = Schema.Struct({
  sub: Schema.String,
  aud: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  iss: Schema.String,
  exp: Schema.Finite,
  nbf: Schema.optional(Schema.Finite),
  email: Schema.optional(Schema.String),
});

const ClaimsFromJson = Schema.fromJsonString(ClaimsSchema);
const decodeClaims = Schema.decodeUnknownOption(ClaimsFromJson);

const defaultFetchJwks = (
  certsUrl: string,
): Effect.Effect<string, unknown, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.get(certsUrl);
    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(
        `Cloudflare Access JWKS request failed with status ${response.status}`,
      );
    }
    return yield* response.text;
  });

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

interface ParsedTokenParts {
  readonly headerPart: string;
  readonly payloadPart: string;
  readonly signaturePart: string;
}

const parseTokenParts = (token: string): Option.Option<ParsedTokenParts> => {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return Option.none();
  }
  const headerPart = parts[0];
  const payloadPart = parts[1];
  const signaturePart = parts[2];
  if (
    headerPart === undefined ||
    headerPart.length === 0 ||
    payloadPart === undefined ||
    payloadPart.length === 0 ||
    signaturePart === undefined ||
    signaturePart.length === 0
  ) {
    return Option.none();
  }
  return Option.some({ headerPart, payloadPart, signaturePart });
};

const decodeHeader = (headerPart: string): Effect.Effect<Option.Option<{ readonly kid: string }>> =>
  Effect.gen(function* () {
    const headerJsonOption = yield* decodeBase64UrlText(headerPart);
    if (Option.isNone(headerJsonOption)) {
      return Option.none();
    }
    const headerOption = decodeJwtHeader(headerJsonOption.value);
    if (Option.isNone(headerOption)) {
      return Option.none();
    }
    return Option.some({ kid: headerOption.value.kid });
  });

interface JwkEntry {
  readonly kid: string;
  readonly kty: string;
  readonly n?: string | undefined;
  readonly e?: string | undefined;
}

const fetchJwksDocument = (
  config: CfAccessConfig,
  fetcher: JwksFetcher,
): Effect.Effect<Option.Option<ReadonlyArray<JwkEntry>>> =>
  Effect.gen(function* () {
    const certsUrl = `https://${config.teamDomain}/cdn-cgi/access/certs`;
    const jwksTextOption = yield* fetcher(certsUrl).pipe(Effect.option);
    if (Option.isNone(jwksTextOption)) {
      return Option.none();
    }
    const jwksOption = decodeJwks(jwksTextOption.value);
    if (Option.isNone(jwksOption)) {
      return Option.none();
    }
    return Option.some(jwksOption.value.keys);
  });

interface RsaJwk {
  readonly n: string;
  readonly e: string;
}

const findRsaKey = (keys: ReadonlyArray<JwkEntry>, kid: string): Option.Option<RsaJwk> => {
  const key = keys.find((candidate) => candidate.kty === "RSA" && candidate.kid === kid);
  if (key === undefined || key.n === undefined || key.e === undefined) {
    return Option.none();
  }
  return Option.some({ n: key.n, e: key.e });
};

const importVerificationKey = (jwk: RsaJwk): Effect.Effect<Option.Option<CryptoKey>> =>
  Effect.gen(function* () {
    const webCrypto = yield* WebCrypto.WebCrypto;
    const jwkObject: JsonWebKey = { kty: "RSA", n: jwk.n, e: jwk.e };
    return yield* Effect.tryPromise({
      try: () =>
        webCrypto.subtle.importKey(
          "jwk",
          jwkObject,
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
          false,
          ["verify"],
        ),
      catch: () => "invalid_key" as const,
    }).pipe(Effect.option);
  });

const verifySignature = (
  signingInput: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
  key: CryptoKey,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const webCrypto = yield* WebCrypto.WebCrypto;
    return yield* Effect.promise(() =>
      webCrypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signingInput),
    );
  });

const audienceMatches = (aud: string | ReadonlyArray<string>, expected: string): boolean => {
  if (Array.isArray(aud)) {
    return aud.includes(expected);
  }
  return aud === expected;
};

const buildAuthUser = (id: string, email: string | undefined): AuthUser =>
  email === undefined || email.length === 0
    ? { id, provider: "cloudflare-access" }
    : { id, email, provider: "cloudflare-access" };

const resolveClaims = (
  payloadPart: string,
  config: CfAccessConfig,
): Effect.Effect<Option.Option<AuthUser>> =>
  Effect.gen(function* () {
    const payloadJsonOption = yield* decodeBase64UrlText(payloadPart);
    if (Option.isNone(payloadJsonOption)) {
      return Option.none();
    }
    const claimsOption = decodeClaims(payloadJsonOption.value);
    if (Option.isNone(claimsOption)) {
      return Option.none();
    }
    const claims = claimsOption.value;
    if (
      claims.sub.length === 0 ||
      !audienceMatches(claims.aud, config.audience) ||
      claims.iss !== `https://${config.teamDomain}`
    ) {
      return Option.none();
    }

    const now = yield* Clock.currentTimeMillis;
    const nowSeconds = Math.floor(now / 1000);
    if (claims.exp <= nowSeconds) {
      return Option.none();
    }
    if (claims.nbf !== undefined && claims.nbf > nowSeconds) {
      return Option.none();
    }

    return Option.some(buildAuthUser(claims.sub, claims.email));
  });

const verifyToken = (
  token: string,
  config: CfAccessConfig,
  fetchJwks: JwksFetcher,
): Effect.Effect<Option.Option<AuthUser>> =>
  Effect.gen(function* () {
    if (!TEAM_DOMAIN_PATTERN.test(config.teamDomain)) {
      return Option.none();
    }

    const partsOption = parseTokenParts(token);
    if (Option.isNone(partsOption)) {
      return Option.none();
    }
    const parts = partsOption.value;

    const headerOption = yield* decodeHeader(parts.headerPart);
    if (Option.isNone(headerOption)) {
      return Option.none();
    }

    const signatureBytesOption = yield* decodeBase64UrlBytes(parts.signaturePart);
    if (Option.isNone(signatureBytesOption)) {
      return Option.none();
    }

    const keysOption = yield* fetchJwksDocument(config, fetchJwks);
    if (Option.isNone(keysOption)) {
      return Option.none();
    }
    const jwkOption = findRsaKey(keysOption.value, headerOption.value.kid);
    if (Option.isNone(jwkOption)) {
      return Option.none();
    }

    const keyOption = yield* importVerificationKey(jwkOption.value);
    if (Option.isNone(keyOption)) {
      return Option.none();
    }

    const signingInput = textToBytes(`${parts.headerPart}.${parts.payloadPart}`);
    const valid = yield* verifySignature(signingInput, signatureBytesOption.value, keyOption.value);
    if (!valid) {
      return Option.none();
    }

    return yield* resolveClaims(parts.payloadPart, config);
  });

export const verifyCloudflareAccessJwt = (
  token: string,
  config: CfAccessConfig,
  fetchJwks?: JwksFetcher,
): Effect.Effect<Option.Option<AuthUser>> => {
  const fetcher: JwksFetcher =
    fetchJwks === undefined
      ? (certsUrl) => defaultFetchJwks(certsUrl).pipe(Effect.provide(FetchHttpClient.layer))
      : fetchJwks;
  return verifyToken(token, config, fetcher);
};
