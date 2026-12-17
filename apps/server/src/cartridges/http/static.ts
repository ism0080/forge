import { Effect } from "effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { contentTypeFor, decodeAssetSegments, isApiPath } from "@app/runtime";

const notFound = (message: string): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe({ error: "not_found", message }, { status: 404 });

export const staticFilesLayer = (staticDir: string) =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const exists = yield* fs.exists(staticDir).pipe(Effect.orElseSucceed(() => false));
      if (!exists) {
        return;
      }

      const staticRoot = path.resolve(staticDir);

      const isFile = (filePath: string): Effect.Effect<boolean> =>
        fs.stat(filePath).pipe(
          Effect.map((info) => info.type === "File"),
          Effect.orElseSucceed(() => false),
        );

      const handler = (
        request: HttpServerRequest.HttpServerRequest,
      ): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
        Effect.gen(function* () {
          const pathname = new URL(request.url, "http://localhost").pathname;
          if (isApiPath(pathname)) {
            return notFound("Not found");
          }

          const segments = decodeAssetSegments(pathname);
          if (segments === undefined) {
            return notFound("Not found");
          }

          const relativePath = segments.join("/");
          const assetPath = relativePath.length > 0 ? relativePath : "index.html";
          const resolvedCandidate = path.resolve(
            staticRoot,
            ...(relativePath.length > 0 ? segments : ["index.html"]),
          );

          if (!resolvedCandidate.startsWith(`${staticRoot}${path.sep}`)) {
            return notFound("Not found");
          }

          if (yield* isFile(resolvedCandidate)) {
            const contentType = contentTypeFor(assetPath);
            return yield* fs.readFile(resolvedCandidate).pipe(
              Effect.map((bytes) =>
                request.method === "HEAD"
                  ? HttpServerResponse.empty({
                      status: 200,
                      headers: { "content-type": contentType },
                    })
                  : HttpServerResponse.uint8Array(bytes, { contentType }),
              ),
              Effect.orElseSucceed(() => notFound("Asset not found")),
            );
          }

          const lastSegment = assetPath.slice(assetPath.lastIndexOf("/") + 1);
          if (lastSegment.includes(".")) {
            return notFound("Asset not found");
          }

          const indexPath = path.resolve(staticRoot, "index.html");
          if (yield* isFile(indexPath)) {
            return yield* fs.readFile(indexPath).pipe(
              Effect.map((bytes) =>
                request.method === "HEAD"
                  ? HttpServerResponse.empty({
                      status: 200,
                      headers: { "content-type": "text/html; charset=utf-8" },
                    })
                  : HttpServerResponse.uint8Array(bytes, {
                      contentType: "text/html; charset=utf-8",
                    }),
              ),
              Effect.orElseSucceed(() => notFound("Not found")),
            );
          }

          return notFound("Not found");
        });

      yield* router.add("GET", "/", handler);
      yield* router.add("GET", "/*", handler);
      yield* router.addAll([
        HttpRouter.route("HEAD", "/", handler),
        HttpRouter.route("HEAD", "/*", handler),
      ]);
    }),
  );
