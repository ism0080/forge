/// <reference types="@cloudflare/workers-types" />

import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { SiteId } from "@ism0080/forge-core";
import {
  AppConfigService,
  CorsMiddleware,
  DbEventsInMemoryLayer,
  DEFAULT_UPLOAD_MAX_BYTES,
  JobsService,
  routes,
  WebhookConfigService,
  WebhookForwardingLive,
} from "@ism0080/forge-runtime";
import * as dbCartridges from "./cartridges/db.js";
import * as jobCartridges from "./cartridges/jobs.js";
import * as storageCartridges from "./cartridges/storage.js";

export interface ForgeWorkerEnv {
  readonly ASSETS: R2Bucket;
  readonly DB: D1Database;
  readonly EXTERNAL_API_URL?: string;
  readonly EXTERNAL_API_KEY?: string;
}

const CONTENT_TYPES = new Map<string, string>([
  ["html", "text/html; charset=utf-8"],
  ["htm", "text/html; charset=utf-8"],
  ["js", "application/javascript; charset=utf-8"],
  ["mjs", "application/javascript; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["json", "application/json; charset=utf-8"],
  ["map", "application/json; charset=utf-8"],
  ["svg", "image/svg+xml"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["avif", "image/avif"],
  ["ico", "image/x-icon"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
  ["ttf", "font/ttf"],
  ["otf", "font/otf"],
  ["wasm", "application/wasm"],
  ["txt", "text/plain; charset=utf-8"],
  ["xml", "application/xml; charset=utf-8"],
  ["webmanifest", "application/manifest+json"],
]);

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

const SAFE_SITE_ID_PATTERN = /^(?!\.{1,2}$)(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]*$/;

const decodeSiteIdParam = (value: string): SiteId | undefined => {
  const decoded = Schema.decodeUnknownOption(SiteId)(value);
  if (Option.isNone(decoded)) {
    return undefined;
  }
  return SAFE_SITE_ID_PATTERN.test(decoded.value) ? decoded.value : undefined;
};

const methodNotAllowed = (): Response =>
  new Response("Method Not Allowed", {
    status: 405,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

const contentTypeFor = (key: string): string => {
  const lastSegment = key.slice(key.lastIndexOf("/") + 1);
  const dot = lastSegment.lastIndexOf(".");
  if (dot === -1) {
    return "text/html; charset=utf-8";
  }
  const extension = lastSegment.slice(dot + 1).toLowerCase();
  return CONTENT_TYPES.get(extension) ?? "application/octet-stream";
};

const normalizeAssetPath = (segments: ReadonlyArray<string>): string =>
  segments.filter((segment) => segment.length > 0 && segment !== "." && segment !== "..").join("/");

const serveSiteAsset = async (
  request: Request,
  env: ForgeWorkerEnv,
  siteId: string,
  assetSegments: ReadonlyArray<string>,
): Promise<Response> => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowed();
  }

  const requestedPath = normalizeAssetPath(assetSegments);
  const assetPath = requestedPath.length > 0 ? requestedPath : "index.html";
  const key = `sites/${siteId}/${assetPath}`;
  const object = await env.ASSETS.get(key);

  if (object !== null) {
    return new Response(request.method === "HEAD" ? null : object.body, {
      status: 200,
      headers: { "content-type": object.httpMetadata?.contentType ?? contentTypeFor(key) },
    });
  }

  // Serve the SPA shell for route-like paths (no file extension), while a
  // missing concrete asset still reports a 404.
  const lastSegment = assetPath.slice(assetPath.lastIndexOf("/") + 1);
  const isAssetPath = lastSegment.includes(".");
  if (isAssetPath) {
    return notFound("Asset not found");
  }

  const indexKey = `sites/${siteId}/index.html`;
  const index = await env.ASSETS.get(indexKey);
  if (index === null) {
    return notFound("Site not found");
  }

  return new Response(request.method === "HEAD" ? null : index.body, {
    status: 200,
    headers: {
      "content-type": index.httpMetadata?.contentType ?? "text/html; charset=utf-8",
    },
  });
};

const makeAppConfigLayer = (): Layer.Layer<AppConfigService> =>
  Layer.succeed(AppConfigService, {
    siteBucket: "forge-sites",
    uploadMaxBytes: DEFAULT_UPLOAD_MAX_BYTES,
  });

const makeWebhookConfigLayer = (env: ForgeWorkerEnv): Layer.Layer<WebhookConfigService> =>
  Layer.succeed(WebhookConfigService, {
    externalApiUrl: Option.fromNullishOr(env.EXTERNAL_API_URL).pipe(
      Option.filter((url) => url.length > 0),
    ),
    externalApiKey: Option.fromNullishOr(env.EXTERNAL_API_KEY).pipe(
      Option.filter((key) => key.length > 0),
      Option.map((key) => Redacted.make(key)),
    ),
  });

const makeWebhookLayers = (env: ForgeWorkerEnv) => {
  const webhookConfigLayer = makeWebhookConfigLayer(env);
  const httpClientLayer = FetchHttpClient.layer;
  const forwarderLayer = WebhookForwardingLive.pipe(
    Layer.provide(Layer.merge(webhookConfigLayer, httpClientLayer)),
  );
  return { webhookConfigLayer, httpClientLayer, forwarderLayer };
};

const makeServicesLayer = (env: ForgeWorkerEnv) => {
  const { webhookConfigLayer, httpClientLayer, forwarderLayer } = makeWebhookLayers(env);
  const dbEventsLayer = DbEventsInMemoryLayer;
  const databaseLayer = dbCartridges.makeD1DatabaseLayer(env.DB).pipe(Layer.provide(dbEventsLayer));
  const schemaLayer = dbCartridges.makeD1SchemaLayer(env.DB).pipe(Layer.provide(dbEventsLayer));
  const jobsLayer = jobCartridges.makeD1JobsLayer(env.DB).pipe(Layer.provide(forwarderLayer));
  const storageLayer = storageCartridges.makeR2StorageLayer(env.ASSETS);

  return Layer.mergeAll(
    makeAppConfigLayer(),
    storageLayer,
    databaseLayer,
    schemaLayer,
    jobsLayer,
    dbEventsLayer,
    webhookConfigLayer,
    httpClientLayer,
    forwarderLayer,
    HttpServer.layerServices,
  );
};

const makeAppLayer = (env: ForgeWorkerEnv) => {
  const routesWithServices = routes.pipe(Layer.provideMerge(makeServicesLayer(env)));
  return Layer.mergeAll(routesWithServices, CorsMiddleware);
};

const buildWebHandler = (env: ForgeWorkerEnv) =>
  HttpRouter.toWebHandler(makeAppLayer(env), { disableLogger: true });

export const handleFetch = async (request: Request, env: ForgeWorkerEnv): Promise<Response> => {
  const url = new URL(request.url);
  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);

  if (segments[0] === "s" && segments[1] !== undefined) {
    const siteId = decodeSiteIdParam(segments[1]);
    if (siteId === undefined) {
      return badRequest("Invalid site id");
    }
    return await serveSiteAsset(request, env, siteId, segments.slice(2));
  }

  const { handler, dispose } = buildWebHandler(env);
  return await handler(request).finally(() => dispose());
};

export const handleScheduled = async (
  controller: ScheduledController,
  env: ForgeWorkerEnv,
): Promise<void> => {
  const { forwarderLayer } = makeWebhookLayers(env);
  const jobsLayer = jobCartridges.makeD1JobsLayer(env.DB).pipe(Layer.provide(forwarderLayer));
  const runDue = Effect.gen(function* () {
    const jobs = yield* JobsService;
    yield* jobs.runDue(controller.scheduledTime);
  });
  await Effect.runPromise(runDue.pipe(Effect.provide(jobsLayer)));
};

export const fetch = handleFetch;
export const scheduled = handleScheduled;

export default {
  fetch: handleFetch,
  scheduled: handleScheduled,
} satisfies ExportedHandler<ForgeWorkerEnv>;
