import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Context, Effect, Predicate } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { createAppMcpServer } from "./server.js";
import type { AppMcpServerOptions } from "./server.js";
import type { AppMcpFetch, AppMcpFetchRequest } from "./tools.js";

export { createAppMcpServer } from "./server.js";
export type { AppMcpServerOptions } from "./server.js";
export { createAppToolHandlers, decodeAppToolArguments } from "./tools.js";
export type {
  AppMcpFetch,
  AppMcpFetchRequest,
  AppMcpToolHandler,
  AppMcpToolOptions,
  AppToolArguments,
  AppToolStructuredContent,
} from "./tools.js";

export type AppMcpHttpOptions = AppMcpServerOptions;

const INTERNAL_API_BASE_URL = "http://internal";

const methodNotAllowedResponse = (): Response =>
  new Response(
    '{"jsonrpc":"2.0","error":{"code":-32000,"message":"Method not allowed."},"id":null}',
    {
      status: 405,
      headers: {
        Allow: "POST, DELETE",
        "Content-Type": "application/json",
      },
    },
  );

/**
 * Handles a stateless MCP Streamable HTTP request (`POST /mcp`) using a fresh
 * server and transport per request. JSON responses are enabled, so no session
 * state or long-lived SSE connection is kept. `GET /mcp` is rejected with 405
 * because the stateless JSON-mode endpoint offers no standalone SSE stream.
 */
export const handleMcpHttpRequest = async (
  request: Request,
  options: AppMcpHttpOptions,
): Promise<Response> => {
  if (request.method === "GET") {
    return methodNotAllowedResponse();
  }

  const server = createAppMcpServer(options);
  // Omitting `sessionIdGenerator` puts the transport in stateless mode.
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });

  const cleanup = async (): Promise<void> => {
    await Promise.allSettled([transport.close(), server.close()]);
  };

  const pending = (async () => {
    await server.connect(transport);
    return await transport.handleRequest(request);
  })();

  return await pending.finally(cleanup);
};

const FORWARDED_AUTH_HEADERS = ["authorization", "cookie", "cf-access-jwt-assertion"] as const;

type ForwardedAuthHeader = (typeof FORWARDED_AUTH_HEADERS)[number];

type ForwardedAuthHeaders = {
  readonly [Key in ForwardedAuthHeader]?: string | undefined;
};

const toWebApiRequest = (
  url: string,
  request: AppMcpFetchRequest,
  incomingHeaders: ForwardedAuthHeaders,
): Request => {
  const headers = new Headers(request.headers);
  for (const name of FORWARDED_AUTH_HEADERS) {
    const value = incomingHeaders[name];
    if (!headers.has(name) && value !== undefined) {
      headers.set(name, value);
    }
  }
  const init: RequestInit = { method: request.method, headers };
  if (Predicate.isString(request.body)) {
    init.body = request.body;
  } else if (request.body !== undefined) {
    init.body = new Uint8Array(request.body).buffer;
  }
  return new Request(url, init);
};

const makeInProcessApiFetch = (
  router: HttpRouter.HttpRouter,
  context: Context.Context<never>,
  incomingHeaders: ForwardedAuthHeaders,
): AppMcpFetch => {
  return (url, init) => {
    const webRequest = toWebApiRequest(url, init, incomingHeaders);
    const innerRequest = HttpServerRequest.fromWeb(webRequest);
    const responseEffect = Effect.gen(function* () {
      const response = yield* router.asHttpEffect();
      const requestContext = yield* Effect.context<never>();
      const webResponse = HttpServerResponse.toWeb(response, { context: requestContext });
      const body = yield* Effect.promise(() => webResponse.arrayBuffer());
      return new Response(body.byteLength === 0 ? null : body, {
        status: webResponse.status,
        statusText: webResponse.statusText,
        headers: webResponse.headers,
      });
    }).pipe(
      Effect.scoped,
      Effect.provideService(HttpServerRequest.HttpServerRequest, innerRequest),
      Effect.provideContext(context),
    );
    return Effect.runPromiseWith(context)(responseEffect);
  };
};

/**
 * Mounts the stateless MCP endpoint (`GET`/`POST`/`DELETE` on `/mcp`) on the
 * current `HttpRouter`. Incoming `/mcp` requests still pass through the
 * adapter's global `CorsMiddleware` and `AuthMiddleware`; tool calls dispatch
 * to in-process API routes, forwarding the caller's `Authorization`, `Cookie`,
 * and `Cf-Access-Jwt-Assertion` headers when present.
 */
export const mcpRouterLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const handler = (request: HttpServerRequest.HttpServerRequest) =>
      Effect.contextWith((context: Context.Context<never>) =>
        Effect.gen(function* () {
          const incomingHeaders: ForwardedAuthHeaders = {
            authorization: request.headers.authorization,
            cookie: request.headers.cookie,
            "cf-access-jwt-assertion": request.headers["cf-access-jwt-assertion"],
          };
          const apiFetch = makeInProcessApiFetch(router, context, incomingHeaders);
          const webRequest = yield* HttpServerRequest.toWeb(request);
          const response = yield* Effect.promise(() =>
            handleMcpHttpRequest(webRequest, {
              baseUrl: INTERNAL_API_BASE_URL,
              fetch: apiFetch,
            }),
          );
          return HttpServerResponse.fromWeb(response);
        }),
      );

    yield* router.add("GET", "/mcp", handler);
    yield* router.add("POST", "/mcp", handler);
    yield* router.add("DELETE", "/mcp", handler);
  }),
);
