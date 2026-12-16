import "varlock/auto-load";
import { createServer } from "node:http";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Config, Effect, Layer } from "effect";
import * as ByteSize from "effect/ByteSize";
import { HttpIncomingMessage, HttpRouter } from "effect/http";
import {
  AppConfigLayer,
  cartridgeFromLayer,
  CorsMiddleware,
  dbEventsCartridge,
  dbEventsConsoleTapCartridge,
  DEFAULT_UPLOAD_MAX_BYTES,
  jobRunnerCartridge,
  optionalCartridge,
  parseDisabledCartridges,
  routes,
  serverConfig,
} from "@ism0080/forge-runtime";
import { SchemaServiceLayer } from "./cartridges/db/schema-service.js";
import { SiteConnectionsLayer } from "./cartridges/db/sqlite-connection.js";
import { SqliteDatabaseLayer } from "./cartridges/db/sqlite.js";
import { scheduledJobsCartridge } from "./cartridges/jobs/index.js";
import { storageCartridge } from "./cartridges/storage/index.js";
import { webhookGatewayCartridge } from "./cartridges/webhook/index.js";

const ServerLive = NodeHttpServer.layerConfig(() => createServer(), serverConfig);

const RequestBodyLimitLive = Layer.effect(
  HttpIncomingMessage.MaxBodySize,
  Config.Number("UPLOAD_MAX_BYTES").pipe(
    Config.withDefault(DEFAULT_UPLOAD_MAX_BYTES),
    Effect.map((bytes) => ByteSize.bytes(bytes)),
  ),
);

const NodeServicesCartridge = cartridgeFromLayer("node-services", NodeServices.layer);
const SiteConnectionsCartridge = cartridgeFromLayer("site-connections", SiteConnectionsLayer);
const AppConfigCartridge = cartridgeFromLayer("app-config", AppConfigLayer);
const RequestBodyLimitCartridge = cartridgeFromLayer("request-body-limit", RequestBodyLimitLive);
const DatabaseCartridge = cartridgeFromLayer("database", SqliteDatabaseLayer);
const SchemaCartridge = cartridgeFromLayer("schema", SchemaServiceLayer);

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
  StorageLive,
  DatabaseLive,
  SchemaLive,
  webhookGatewayCartridge.layer,
  JobsLive,
);

const OPTIONAL_CARTRIDGE_NAMES: ReadonlySet<string> = new Set([
  dbEventsConsoleTapCartridge.name,
  jobRunnerCartridge.name,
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
    );
  }),
);

const ApplicationServicesLive = Layer.merge(
  InfrastructureLayer,
  Layer.merge(RequiredServicesLayer, OptionalServicesLive),
);

const HttpLive = Layer.merge(
  HttpRouter.layer,
  CorsMiddleware.pipe(Layer.provide(HttpRouter.layer)),
);

const main = HttpRouter.serve(routes).pipe(
  Layer.provide(Layer.mergeAll(ServerLive, HttpLive, ApplicationServicesLive)),
);

Layer.launch(main).pipe(NodeRuntime.runMain);
