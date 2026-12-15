/// <reference types="@cloudflare/workers-types" />

import { Schema } from "effect";

export interface ForgeWorkerEnv {
  readonly ASSETS: R2Bucket;
  readonly DB: D1Database;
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

const HealthResponseSchema = Schema.Struct({
  healthy: Schema.Literal(true),
});
const encodeHealthResponse = Schema.encodeSync(Schema.fromJsonString(HealthResponseSchema));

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

export const handleFetch = async (request: Request, env: ForgeWorkerEnv): Promise<Response> => {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (pathname === "/health") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return methodNotAllowed();
    }
    return new Response(
      request.method === "HEAD" ? null : encodeHealthResponse({ healthy: true }),
      {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return jsonResponse(
      encodeErrorResponse({
        error: "not_implemented",
        message: "The Forge cloud API adapter (D1/R2) is not implemented yet",
      }),
      501,
    );
  }

  const segments = pathname.split("/").filter((segment) => segment.length > 0);
  if (segments[0] === "s" && segments[1] !== undefined) {
    const siteId = segments[1];
    return await serveSiteAsset(request, env, siteId, segments.slice(2));
  }

  return notFound("Route not found");
};

export const handleScheduled = async (
  _controller: ScheduledController,
  _env: ForgeWorkerEnv,
): Promise<void> => {
  // Cron trigger stub. Job dispatch through the D1/R2 adapter will land here.
};

export const fetch = handleFetch;
export const scheduled = handleScheduled;

export default {
  fetch: handleFetch,
  scheduled: handleScheduled,
} satisfies ExportedHandler<ForgeWorkerEnv>;
