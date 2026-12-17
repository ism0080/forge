import "varlock/auto-load";
import { createServer } from "node:http";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { mcpRouterLayer } from "@app/mcp/http";
import {
  AuthConfigService,
  AuthMiddleware,
  AuthServiceLive,
  CorsMiddleware,
  LoggingLayer,
  RequestIdMiddleware,
  routes,
  serverConfig,
} from "@app/runtime";
import {
  NodeServicesCartridge,
  RateLimitConfigLayer,
  RequestBodyLimitCartridge,
  SqliteNotesRepositoryLayer,
  cacheCartridge,
  mailCartridge,
  optionalCartridge,
  parseDisabledCartridges,
  queueCartridge,
  rateLimitCartridge,
  staticFilesLayer,
  storageCartridge,
} from "./cartridges/index.js";

const ServerLive = NodeHttpServer.layerConfig(() => createServer(), serverConfig);

const NodeServicesLive = NodeServicesCartridge.layer;
const StorageLive = storageCartridge.layer.pipe(Layer.provide(NodeServicesLive));
const NotesRepositoryLive = SqliteNotesRepositoryLayer.pipe(Layer.provide(NodeServicesLive));

const AuthLive = Layer.merge(
  AuthConfigService.layer,
  AuthServiceLive.pipe(Layer.provide(AuthConfigService.layer)),
);

const RequiredServicesLive = Layer.mergeAll(
  AuthLive,
  LoggingLayer,
  NodeServicesLive,
  RequestBodyLimitCartridge.layer,
  cacheCartridge.layer,
  queueCartridge.layer,
  RateLimitConfigLayer,
  mailCartridge.layer,
  StorageLive,
  NotesRepositoryLive,
);

const StaticLive = Layer.unwrap(
  Effect.gen(function* () {
    const staticDir = yield* Config.String("STATIC_DIR").pipe(
      Config.withDefault(""),
      Config.map((value) => value.trim()),
    );
    if (staticDir.length === 0) {
      return Layer.empty;
    }
    return staticFilesLayer(staticDir);
  }),
);

const MiddlewareLive = Layer.unwrap(
  Effect.gen(function* () {
    const disabledValue = yield* Config.String("DISABLED_CARTRIDGES").pipe(Config.withDefault(""));
    const disabled = new Set(parseDisabledCartridges(disabledValue));
    return Layer.mergeAll(
      RequestIdMiddleware,
      CorsMiddleware,
      AuthMiddleware,
      optionalCartridge(rateLimitCartridge, disabled),
    );
  }),
);

const ApplicationLayer = Layer.mergeAll(routes, StaticLive, mcpRouterLayer, MiddlewareLive);

const ServedHttpLive = HttpRouter.serve(ApplicationLayer, { disableLogger: true }).pipe(
  Layer.provide(ServerLive),
);

const main = ServedHttpLive.pipe(Layer.provideMerge(RequiredServicesLive));

Layer.launch(main).pipe(NodeRuntime.runMain);
