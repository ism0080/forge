import "varlock/auto-load";
import { createServer } from "node:http";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { CorsMiddleware, routes, serverConfig } from "@ism0080/forge-runtime";
import {
  AppConfigCartridge,
  cacheCartridge,
  cacheInvalidationTapCartridge,
  DatabaseCartridge,
  dbEventsCartridge,
  dbEventsConsoleTapCartridge,
  jobRunnerCartridge,
  mailCartridge,
  NodeServicesCartridge,
  optionalCartridge,
  parseDisabledCartridges,
  RateLimitConfigLayer,
  rateLimitCartridge,
  RequestBodyLimitCartridge,
  scheduledJobsCartridge,
  SchemaCartridge,
  SiteConnectionsCartridge,
  storageCartridge,
  webhookGatewayCartridge,
} from "./cartridges/index.js";

const ServerLive = NodeHttpServer.layerConfig(() => createServer(), serverConfig);

const InfrastructureLayer = Layer.mergeAll(
  SiteConnectionsCartridge.layer,
  dbEventsCartridge.layer,
  NodeServicesCartridge.layer,
);

const StorageLive = storageCartridge.layer.pipe(Layer.provide(NodeServicesCartridge.layer));
const DatabaseLive = DatabaseCartridge.layer.pipe(Layer.provide(InfrastructureLayer));
const SchemaLive = SchemaCartridge.layer.pipe(Layer.provide(InfrastructureLayer));

const JobsLive = scheduledJobsCartridge.layer.pipe(
  Layer.provide(Layer.merge(InfrastructureLayer, webhookGatewayCartridge.layer)),
);

const RequiredServicesLayer = Layer.mergeAll(
  AppConfigCartridge.layer,
  RequestBodyLimitCartridge.layer,
  cacheCartridge.layer,
  RateLimitConfigLayer,
  mailCartridge.layer,
  StorageLive,
  DatabaseLive,
  SchemaLive,
  webhookGatewayCartridge.layer,
  JobsLive,
);

const OPTIONAL_CARTRIDGE_NAMES: ReadonlySet<string> = new Set([
  dbEventsConsoleTapCartridge.name,
  jobRunnerCartridge.name,
  cacheInvalidationTapCartridge.name,
  rateLimitCartridge.name,
]);

const OptionalServicesLive = Layer.unwrap(
  Effect.gen(function* () {
    const disabledValue = yield* Config.String("FORGE_DISABLED_CARTRIDGES").pipe(
      Config.withDefault(""),
    );
    const disabledNames = parseDisabledCartridges(disabledValue);
    for (const name of disabledNames) {
      if (!OPTIONAL_CARTRIDGE_NAMES.has(name)) {
        yield* Effect.logWarning(
          `FORGE_DISABLED_CARTRIDGES ignored "${name}": only optional cartridges (${[
            ...OPTIONAL_CARTRIDGE_NAMES,
          ].join(", ")}) can be disabled`,
        );
      }
    }
    const disabled = new Set(disabledNames);

    return Layer.mergeAll(
      optionalCartridge(dbEventsConsoleTapCartridge, disabled).pipe(
        Layer.provide(dbEventsCartridge.layer),
      ),
      optionalCartridge(jobRunnerCartridge, disabled).pipe(Layer.provide(JobsLive)),
      optionalCartridge(cacheInvalidationTapCartridge, disabled).pipe(
        Layer.provide(Layer.merge(dbEventsCartridge.layer, cacheCartridge.layer)),
      ),
    );
  }),
);

const ApplicationServicesLive = Layer.merge(
  InfrastructureLayer,
  Layer.merge(RequiredServicesLayer, OptionalServicesLive),
);

const HttpLive = Layer.unwrap(
  Effect.gen(function* () {
    const disabledValue = yield* Config.String("FORGE_DISABLED_CARTRIDGES").pipe(
      Config.withDefault(""),
    );
    const disabled = new Set(parseDisabledCartridges(disabledValue));
    const middleware = Layer.mergeAll(
      CorsMiddleware,
      optionalCartridge(rateLimitCartridge, disabled),
    );
    const routerWithMiddleware = middleware.pipe(Layer.provideMerge(HttpRouter.layer));
    return routerWithMiddleware;
  }),
);

const ServedHttpLive = HttpRouter.serve(routes).pipe(
  Layer.provide(Layer.mergeAll(ServerLive, HttpLive)),
);

const main = ServedHttpLive.pipe(Layer.provideMerge(ApplicationServicesLive));

Layer.launch(main).pipe(NodeRuntime.runMain);
