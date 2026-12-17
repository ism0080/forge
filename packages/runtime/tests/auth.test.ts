import { describe, expect, it } from "@effect/vitest";
import { UnauthorizedError } from "@app/core";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { WebCrypto } from "effect/crypto";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import {
  AuthConfigService,
  AuthMiddleware,
  AuthService,
  AuthServiceLive,
  CF_ACCESS_JWT_HEADER,
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  createSessionToken,
  formatSessionCookie,
  makeAuthConfigLayer,
  parseCookieHeader,
  verifyCloudflareAccessJwt,
  verifySessionToken,
} from "../src/index.js";
import type { CfAccessConfig, JwksFetcher } from "../src/index.js";
import {
  base64UrlEncodeBytes,
  base64UrlEncodeText,
  textToBytes,
} from "../src/services/auth/encoding.js";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

interface TestJwtHeader {
  readonly alg: string;
  readonly kid: string;
}

interface TestClaims {
  readonly sub: string;
  readonly aud: string | ReadonlyArray<string>;
  readonly iss: string;
  readonly exp: number;
  readonly nbf?: number;
  readonly email?: string;
}

const signJwt = (
  subtle: SubtleCrypto,
  privateKey: CryptoKey,
  header: TestJwtHeader,
  claims: TestClaims,
): Effect.Effect<string> =>
  Effect.promise(async () => {
    const headerPart = base64UrlEncodeText(encodeJson(header));
    const payloadPart = base64UrlEncodeText(encodeJson(claims));
    const signingInput = textToBytes(`${headerPart}.${payloadPart}`);
    const signature = await subtle.sign("RSASSA-PKCS1-v1_5", privateKey, signingInput);
    return `${headerPart}.${payloadPart}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
  });

const makeRoutes = () =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      yield* router.add("GET", "/api/test", HttpServerResponse.text("api-ok"));
      yield* router.add("GET", "/health", HttpServerResponse.text("healthy"));
    }),
  );

const toHandler = (layer: Layer.Layer<AuthConfigService>) =>
  HttpRouter.toWebHandler(
    Layer.mergeAll(makeRoutes(), AuthMiddleware).pipe(Layer.provideMerge(layer)),
    {
      disableLogger: true,
    },
  );

type Handler = (request: Request) => Promise<Response>;

const withTestHandler = <A>(
  layer: Layer.Layer<AuthConfigService>,
  run: (handler: Handler) => Effect.Effect<A>,
): Effect.Effect<A> =>
  Effect.scoped(
    Effect.gen(function* () {
      const { handler } = yield* Effect.acquireRelease(
        Effect.sync(() => toHandler(layer)),
        (resource) => Effect.promise(() => resource.dispose()),
      );
      return yield* run(handler);
    }),
  );

const fakeFetchForJwks =
  (jwksJson: string): typeof fetch =>
  async () =>
    new Response(jwksJson, {
      status: 200,
      headers: { "content-type": "application/json" },
    });

describe("session tokens", () => {
  it.effect("creates and verifies a signed session token round-trip", () =>
    Effect.gen(function* () {
      const token = yield* createSessionToken(
        { id: "user-1", email: "user@example.com" },
        "session-secret",
      );
      expect(token.split(".")).toHaveLength(2);

      const verified = yield* verifySessionToken(token, "session-secret");
      expect(Option.getOrNull(verified)).toEqual({
        id: "user-1",
        email: "user@example.com",
        provider: "session",
      });

      const wrongSecret = yield* verifySessionToken(token, "different-secret");
      expect(Option.isNone(wrongSecret)).toBe(true);
    }),
  );

  it.effect("omits email when absent and rejects tampered signatures", () =>
    Effect.gen(function* () {
      const token = yield* createSessionToken({ id: "user-2" }, "session-secret");
      const verified = yield* verifySessionToken(token, "session-secret");
      const user = Option.getOrNull(verified);
      expect(user).toEqual({ id: "user-2", provider: "session" });
      expect(user?.email).toBeUndefined();

      const parts = token.split(".");
      const payloadPart = parts[0] ?? "";
      const signaturePart = parts[1] ?? "";
      const replacement = signaturePart.endsWith("A") ? "B" : "A";
      const tamperedSignature = `${payloadPart}.${signaturePart.slice(0, -1)}${replacement}`;
      expect(Option.isNone(yield* verifySessionToken(tamperedSignature, "session-secret"))).toBe(
        true,
      );

      const tamperedPayload = `${payloadPart.slice(0, -1)}${payloadPart.endsWith("A") ? "B" : "A"}.${signaturePart}`;
      expect(Option.isNone(yield* verifySessionToken(tamperedPayload, "session-secret"))).toBe(
        true,
      );

      const malformed = yield* verifySessionToken("not-a-token", "session-secret");
      expect(Option.isNone(malformed)).toBe(true);
    }),
  );

  it.effect("rejects an expired token after the clock advances", () =>
    Effect.gen(function* () {
      const token = yield* createSessionToken({ id: "user-3" }, "session-secret", 60);
      const beforeExpiry = yield* verifySessionToken(token, "session-secret");
      expect(Option.isSome(beforeExpiry)).toBe(true);

      yield* TestClock.adjust("61 seconds");

      const afterExpiry = yield* verifySessionToken(token, "session-secret");
      expect(Option.isNone(afterExpiry)).toBe(true);
    }),
  );

  it.effect("rejects tokens verified with an empty secret or an empty subject", () =>
    Effect.gen(function* () {
      const validToken = yield* createSessionToken({ id: "user-4" }, "session-secret");
      expect(Option.isNone(yield* verifySessionToken(validToken, ""))).toBe(true);

      const emptySubjectToken = yield* createSessionToken({ id: "" }, "session-secret");
      expect(Option.isNone(yield* verifySessionToken(emptySubjectToken, "session-secret"))).toBe(
        true,
      );
    }),
  );
});

describe("session cookies", () => {
  it("parses cookie headers safely", () => {
    expect(
      Option.getOrNull(
        parseCookieHeader("foo=1; app_session=abc.def; other=2", SESSION_COOKIE_NAME),
      ),
    ).toBe("abc.def");
    expect(Option.isNone(parseCookieHeader("foo=1; bar=2", SESSION_COOKIE_NAME))).toBe(true);
    expect(Option.isNone(parseCookieHeader("malformed", SESSION_COOKIE_NAME))).toBe(true);
    expect(Option.isNone(parseCookieHeader(undefined, SESSION_COOKIE_NAME))).toBe(true);
  });

  it("formats and clears the session cookie", () => {
    expect(formatSessionCookie("token-value")).toBe(
      `app_session=token-value; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 7}`,
    );
    expect(formatSessionCookie("token-value", { maxAgeSeconds: 60, secure: true })).toBe(
      "app_session=token-value; HttpOnly; SameSite=Lax; Path=/; Max-Age=60; Secure",
    );
    expect(clearSessionCookie()).toBe("app_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
    expect(clearSessionCookie(true)).toBe(
      "app_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure",
    );
  });
});

describe("Cloudflare Access JWT verification", () => {
  const config: CfAccessConfig = {
    teamDomain: "team.cloudflareaccess.com",
    audience: "aud-123",
  };

  it.effect(
    "accepts a valid RS256 token and rejects invalid audience, expiry, nbf, signature, and kid",
    () =>
      Effect.gen(function* () {
        const webCrypto = yield* WebCrypto.WebCrypto;
        const keyPair = yield* Effect.promise(() =>
          webCrypto.subtle.generateKey(
            {
              name: "RSASSA-PKCS1-v1_5",
              modulusLength: 2048,
              publicExponent: new Uint8Array([1, 0, 1]),
              hash: "SHA-256",
            },
            true,
            ["sign", "verify"],
          ),
        );
        const exportedJwk = yield* Effect.promise(() =>
          webCrypto.subtle.exportKey("jwk", keyPair.publicKey),
        );
        const jwksJson = encodeJson({
          keys: [
            {
              kid: "test-key",
              kty: "RSA",
              n: exportedJwk.n,
              e: exportedJwk.e,
            },
          ],
        });
        const fetchJwks: JwksFetcher = (certsUrl) =>
          Effect.sync(() => {
            expect(certsUrl).toBe("https://team.cloudflareaccess.com/cdn-cgi/access/certs");
            return jwksJson;
          });

        const issuer = "https://team.cloudflareaccess.com";
        const header: TestJwtHeader = { alg: "RS256", kid: "test-key" };
        const validToken = yield* signJwt(webCrypto.subtle, keyPair.privateKey, header, {
          sub: "cf-user-1",
          email: "cf@example.com",
          aud: ["other-aud", "aud-123"],
          iss: issuer,
          exp: 4_000_000_000,
          nbf: 0,
        });
        const valid = yield* verifyCloudflareAccessJwt(validToken, config, fetchJwks);
        expect(Option.getOrNull(valid)).toEqual({
          id: "cf-user-1",
          email: "cf@example.com",
          provider: "cloudflare-access",
        });

        const wrongIssuer = yield* signJwt(webCrypto.subtle, keyPair.privateKey, header, {
          sub: "cf-user-iss",
          aud: "aud-123",
          iss: "https://other.cloudflareaccess.com",
          exp: 4_000_000_000,
        });
        expect(
          Option.isNone(yield* verifyCloudflareAccessJwt(wrongIssuer, config, fetchJwks)),
        ).toBe(true);

        let invalidDomainFetched = false;
        const invalidDomainFetcher: JwksFetcher = () =>
          Effect.sync(() => {
            invalidDomainFetched = true;
            return jwksJson;
          });
        const invalidDomain = yield* verifyCloudflareAccessJwt(
          validToken,
          { ...config, teamDomain: "evil.com/foo#" },
          invalidDomainFetcher,
        );
        expect(Option.isNone(invalidDomain)).toBe(true);
        expect(invalidDomainFetched).toBe(false);

        const wrongAudience = yield* signJwt(webCrypto.subtle, keyPair.privateKey, header, {
          sub: "cf-user-2",
          aud: "wrong-aud",
          iss: issuer,
          exp: 4_000_000_000,
        });
        expect(
          Option.isNone(yield* verifyCloudflareAccessJwt(wrongAudience, config, fetchJwks)),
        ).toBe(true);

        const expired = yield* signJwt(webCrypto.subtle, keyPair.privateKey, header, {
          sub: "cf-user-3",
          aud: "aud-123",
          iss: issuer,
          exp: 0,
        });
        expect(Option.isNone(yield* verifyCloudflareAccessJwt(expired, config, fetchJwks))).toBe(
          true,
        );

        const futureNbf = yield* signJwt(webCrypto.subtle, keyPair.privateKey, header, {
          sub: "cf-user-4",
          aud: "aud-123",
          iss: issuer,
          exp: 4_000_000_000,
          nbf: 4_000_000_000,
        });
        expect(Option.isNone(yield* verifyCloudflareAccessJwt(futureNbf, config, fetchJwks))).toBe(
          true,
        );

        const validParts = validToken.split(".");
        const tamperedPayloadClaims: TestClaims = {
          sub: "cf-user-admin",
          aud: "aud-123",
          iss: issuer,
          exp: 4_000_000_000,
        };
        const tamperedToken = `${validParts[0] ?? ""}.${base64UrlEncodeText(encodeJson(tamperedPayloadClaims))}.${validParts[2] ?? ""}`;
        expect(
          Option.isNone(yield* verifyCloudflareAccessJwt(tamperedToken, config, fetchJwks)),
        ).toBe(true);

        const unknownKid = yield* signJwt(
          webCrypto.subtle,
          keyPair.privateKey,
          { alg: "RS256", kid: "unknown-key" },
          { sub: "cf-user-5", aud: "aud-123", iss: issuer, exp: 4_000_000_000 },
        );
        expect(Option.isNone(yield* verifyCloudflareAccessJwt(unknownKid, config, fetchJwks))).toBe(
          true,
        );
      }),
  );
});

describe("AuthMiddleware", () => {
  it.effect("enforces API_TOKEN bearer auth when configured", () =>
    withTestHandler(makeAuthConfigLayer({ apiToken: "secret-token" }), (handler) =>
      Effect.gen(function* () {
        const unauthorized = yield* Effect.promise(() =>
          handler(new Request("http://app.test/api/test")),
        );
        expect(unauthorized.status).toBe(401);
        expect(yield* Effect.promise(() => unauthorized.json())).toEqual({
          error: "unauthorized",
          message: "Unauthorized",
        });

        const wrong = yield* Effect.promise(() =>
          handler(
            new Request("http://app.test/api/test", {
              headers: { authorization: "Bearer wrong-token" },
            }),
          ),
        );
        expect(wrong.status).toBe(401);

        const authorized = yield* Effect.promise(() =>
          handler(
            new Request("http://app.test/api/test", {
              headers: { authorization: "Bearer secret-token" },
            }),
          ),
        );
        expect(authorized.status).toBe(200);
        expect(yield* Effect.promise(() => authorized.text())).toBe("api-ok");

        const health = yield* Effect.promise(() => handler(new Request("http://app.test/health")));
        expect(health.status).toBe(200);
      }),
    ),
  );

  it.effect("accepts a valid session cookie", () =>
    Effect.gen(function* () {
      const token = yield* createSessionToken(
        { id: "cookie-user", email: "cookie@example.com" },
        "session-secret",
        60 * 60 * 24 * 365 * 100,
      );
      yield* withTestHandler(makeAuthConfigLayer({ sessionSecret: "session-secret" }), (handler) =>
        Effect.gen(function* () {
          const missing = yield* Effect.promise(() =>
            handler(new Request("http://app.test/api/test")),
          );
          expect(missing.status).toBe(401);

          const authorized = yield* Effect.promise(() =>
            handler(
              new Request("http://app.test/api/test", {
                headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
              }),
            ),
          );
          expect(authorized.status).toBe(200);

          const invalid = yield* Effect.promise(() =>
            handler(
              new Request("http://app.test/api/test", {
                headers: { cookie: `${SESSION_COOKIE_NAME}=invalid.token` },
              }),
            ),
          );
          expect(invalid.status).toBe(401);
        }),
      );
    }),
  );

  it.effect("accepts a valid Cloudflare Access JWT", () =>
    Effect.gen(function* () {
      const webCrypto = yield* WebCrypto.WebCrypto;
      const keyPair = yield* Effect.promise(() =>
        webCrypto.subtle.generateKey(
          {
            name: "RSASSA-PKCS1-v1_5",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
          },
          true,
          ["sign", "verify"],
        ),
      );
      const exportedJwk = yield* Effect.promise(() =>
        webCrypto.subtle.exportKey("jwk", keyPair.publicKey),
      );
      const jwksJson = encodeJson({
        keys: [
          {
            kid: "middleware-key",
            kty: "RSA",
            n: exportedJwk.n,
            e: exportedJwk.e,
          },
        ],
      });
      const token = yield* signJwt(
        webCrypto.subtle,
        keyPair.privateKey,
        { alg: "RS256", kid: "middleware-key" },
        {
          sub: "cf-middleware-user",
          aud: "middleware-aud",
          iss: "https://team.cloudflareaccess.com",
          exp: 4_000_000_000,
          nbf: 0,
        },
      );

      const configLayer = makeAuthConfigLayer({
        cfAccessTeamDomain: "team.cloudflareaccess.com",
        cfAccessAud: "middleware-aud",
      });
      const fetchLayer = Layer.succeed(FetchHttpClient.Fetch, fakeFetchForJwks(jwksJson));
      const layer = Layer.mergeAll(configLayer, fetchLayer);
      yield* withTestHandler(layer, (handler) =>
        Effect.gen(function* () {
          const missing = yield* Effect.promise(() =>
            handler(new Request("http://app.test/api/test")),
          );
          expect(missing.status).toBe(401);

          const authorized = yield* Effect.promise(() =>
            handler(
              new Request("http://app.test/api/test", {
                headers: { [CF_ACCESS_JWT_HEADER]: token },
              }),
            ),
          );
          expect(authorized.status).toBe(200);
        }),
      );
    }),
  );

  it.effect("passes through in open local-dev mode when no provider is configured", () =>
    withTestHandler(makeAuthConfigLayer(undefined), (handler) =>
      Effect.gen(function* () {
        const response = yield* Effect.promise(() =>
          handler(new Request("http://app.test/api/test")),
        );
        expect(response.status).toBe(200);
      }),
    ),
  );
});

describe("AuthService", () => {
  it.effect("resolves users and fails requireUser with UnauthorizedError", () =>
    Effect.gen(function* () {
      const layer = AuthServiceLive.pipe(
        Layer.provide(makeAuthConfigLayer({ apiToken: "service-token" })),
      );
      yield* Effect.gen(function* () {
        const auth = yield* AuthService;
        const authorizedRequest = HttpServerRequest.fromWeb(
          new Request("http://app.test/api/test", {
            headers: { authorization: "Bearer service-token" },
          }),
        );
        const resolved = yield* auth.resolveUser(authorizedRequest);
        expect(Option.getOrNull(resolved)).toEqual({ id: "api-token", provider: "token" });
        const required = yield* auth.requireUser(authorizedRequest);
        expect(required).toEqual({ id: "api-token", provider: "token" });

        const unauthorizedRequest = HttpServerRequest.fromWeb(
          new Request("http://app.test/api/test"),
        );
        const none = yield* auth.resolveUser(unauthorizedRequest);
        expect(Option.isNone(none)).toBe(true);
        const error = yield* Effect.flip(auth.requireUser(unauthorizedRequest));
        expect(error).toBeInstanceOf(UnauthorizedError);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("reads session secret and Cloudflare Access from config layer", () =>
    Effect.gen(function* () {
      const config = yield* AuthConfigService;
      const sessionSecret = Option.getOrNull(config.sessionSecret);
      expect(sessionSecret).not.toBeNull();
      if (sessionSecret !== null) {
        expect(Redacted.value(sessionSecret)).toBe("secret-session");
      }
      expect(Option.getOrNull(config.cfAccess)).toEqual({
        teamDomain: "team.cloudflareaccess.com",
        audience: "aud-123",
      });
    }).pipe(
      Effect.provide(
        makeAuthConfigLayer({
          sessionSecret: "secret-session",
          cfAccessTeamDomain: " team.cloudflareaccess.com ",
          cfAccessAud: " aud-123 ",
        }),
      ),
    ),
  );
});
