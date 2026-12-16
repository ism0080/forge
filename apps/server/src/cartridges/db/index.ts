import { cartridgeFromLayer } from "@ism0080/forge-runtime";
import { SchemaServiceLayer } from "./schema-service.js";
import { SiteConnectionsLayer } from "./sqlite-connection.js";
import { SqliteDatabaseLayer } from "./sqlite.js";

export {
  DbClockLayer,
  DbClockService,
  dbEventsCartridge,
  dbEventsConsoleTapCartridge,
  parseLimit,
  parseSortBy,
  parseSortDir,
  randomId,
  siteStorageKey,
} from "@ism0080/forge-runtime";
export type { DbClockApi } from "@ism0080/forge-runtime";
export { SchemaServiceLayer } from "./schema-service.js";
export {
  prepareStatement,
  runInTransaction,
  SiteConnectionsLayer,
  SiteConnectionsService,
} from "./sqlite-connection.js";
export type { SiteConnections, SiteDb } from "./sqlite-connection.js";
export { SqliteDatabaseLayer } from "./sqlite.js";

export const SiteConnectionsCartridge = cartridgeFromLayer(
  "site-connections",
  SiteConnectionsLayer,
);
export const DatabaseCartridge = cartridgeFromLayer("database", SqliteDatabaseLayer);
export const SchemaCartridge = cartridgeFromLayer("schema", SchemaServiceLayer);
