/// <reference types="@cloudflare/workers-types" />

import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import {
  AuthMiddleware,
  AuthServiceLive,
  CorsMiddleware,
  type QueueHandler,
  type QueueMessage,
  RequestIdMiddleware,
  contentTypeFor,
  decodeAssetSegments,
  isApiPath,
  makeAuthConfigLayer,
  makeLoggingConfigLayer,
  routes,
} from "@app/runtime";
import { cacheCartridge } from "./cartridges/cache.js";
import { notesCartridge } from "./cartridges/notes.js";
import { handleQueueBatch, queueCartridge } from "./cartridges/queue.js";
import { storageCartridge } from "./cartridges/storage.js";
import type { AppWorkerEnv } from "./env.js";
import { mcpRouterLayer } from "@app/mcp/http";

export type { AppWorkerEnv } from "./env.js";

const ErrorResponseSchema = Schema.Struct({
  error: Schema.String,
  message: Schema.String,
});
const encodeErrorResponse = Schema.encodeSync(Schema.fromJsonString(ErrorResponseSchema));

const jsonResponse = (body: string, status: number): Response =>
  new Response(body, {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const notFound = (message: string): Response =>
  jsonResponse(encodeErrorResponse({ error: "not_found", message }), 404);

const badRequest = (message: string): Response =>
  jsonResponse(encodeErrorResponse({ error: "bad_request", message }), 400);

const methodNotAllowed = (): Response =>
  new Response("Method Not Allowed", {
    status: 405,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

const fetchAsset = async (
  request: Request,
  env: AppWorkerEnv,
  assetPath: string,
): Promise<Response | null> => {
  const assetUrl = new URL(`/${assetPath}`, request.url);
  const response = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method }));
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  return response;
};

const withContentType = (response: Response, request: Request, assetPath: string): Response => {
  const existing = response.headers.get("content-type");
  if (existing !== null && existing.length > 0) {
    return response;
  }
  return new Response(request.method === "HEAD" ? null : response.body, {
    status: response.status,
    headers: { "content-type": contentTypeFor(assetPath) },
  });
};

const serveStaticAsset = async (request: Request, env: AppWorkerEnv): Promise<Response> => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowed();
  }

  const url = new URL(request.url);
  const segments = decodeAssetSegments(url.pathname);
  if (segments === undefined) {
    return badRequest("Invalid asset path");
  }

  const requestedPath = segments.join("/");
  const assetPath = requestedPath.length > 0 ? requestedPath : "index.html";
  const asset = await fetchAsset(request, env, assetPath);
  if (asset !== null) {
    return withContentType(asset, request, assetPath);
  }

  // Serve the SPA shell for route-like paths (no file extension), while a
  // missing concrete asset still reports a 404.
  const lastSegment = assetPath.slice(assetPath.lastIndexOf("/") + 1);
  if (lastSegment.includes(".")) {
    return notFound("Asset not found");
  }

  const index = await fetchAsset(request, env, "index.html");
  if (index === null) {
    return notFound("Asset not found");
  }
  return withContentType(index, request, "index.html");
};

// Cartridges are composed from their named `.layer` records. The worker builds a
// fresh web handler per request and disposes it via `handler(request).finally(dispose)`,
// so the request scope already tears down every cartridge layer; wrapping these in
// `withCartridgeLifecycle` would only add redundant nested scopes.
const makeServicesLayer = (env: AppWorkerEnv) =>
  Layer.mergeAll(
    notesCartridge(env).layer,
    storageCartridge(env).layer,
    cacheCartridge(env).layer,
    queueCartridge(env).layer,
    HttpServer.layerServices,
  );

const makeAppLayer = (env: AppWorkerEnv) => {
  const logging = makeLoggingConfigLayer({
    logLevel: env.LOG_LEVEL,
    logFormat: env.LOG_FORMAT,
    nodeEnv: "production",
  });
  const authConfig = makeAuthConfigLayer({
    apiToken: env.API_TOKEN,
    sessionSecret: env.SESSION_SECRET,
    cfAccessTeamDomain: env.CF_ACCESS_TEAM_DOMAIN,
    cfAccessAud: env.CF_ACCESS_AUD,
  });
  const authService = AuthServiceLive.pipe(Layer.provide(authConfig));
  const services = Layer.mergeAll(makeServicesLayer(env), authConfig, authService, logging);
  return Layer.mergeAll(
    routes,
    RequestIdMiddleware,
    CorsMiddleware,
    AuthMiddleware,
    mcpRouterLayer,
  ).pipe(Layer.provideMerge(services));
};

const buildWebHandler = (env: AppWorkerEnv) =>
  HttpRouter.toWebHandler(makeAppLayer(env), { disableLogger: true });

export const handleFetch = async (request: Request, env: AppWorkerEnv): Promise<Response> => {
  const url = new URL(request.url);
  if (isApiPath(url.pathname)) {
    const { handler, dispose } = buildWebHandler(env);
    return await handler(request).finally(dispose);
  }
  return await serveStaticAsset(request, env);
};

const queueHandlers: ReadonlyMap<string, QueueHandler> = new Map();

export const handleQueue = async (
  batch: MessageBatch<QueueMessage>,
  _env: AppWorkerEnv,
): Promise<void> => {
  await Effect.runPromise(handleQueueBatch(batch, queueHandlers));
};

export const fetch = handleFetch;

export default {
  fetch: handleFetch,
  queue: handleQueue,
} satisfies ExportedHandler<AppWorkerEnv, QueueMessage>;
