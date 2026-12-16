import { cartridgeFromLayer, withCartridgeLifecycle } from "./cartridge.js";
import { DbEventsConsoleTapLayer, DbEventsInMemoryLayer } from "../services/db/events.js";

export const dbEventsCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("db-events", DbEventsInMemoryLayer),
);

export const dbEventsConsoleTapCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("db-events-console-tap", DbEventsConsoleTapLayer),
);
