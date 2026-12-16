import { cartridgeFromLayer } from "@ism0080/forge-runtime";
import { LocalFileStorageLayer } from "./local-file.js";

export { LocalFileStorageLayer } from "./local-file.js";

export const storageCartridge = cartridgeFromLayer("storage", LocalFileStorageLayer);
