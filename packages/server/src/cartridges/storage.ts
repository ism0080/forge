import { LocalFileStorageLayer } from "../services/storage/local-file.js";
import { cartridgeFromLayer } from "./cartridge.js";

export const storageCartridge = cartridgeFromLayer("storage", LocalFileStorageLayer);
