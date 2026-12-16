import { Config, Effect, Layer } from "effect";
import { cartridgeFromLayer } from "@ism0080/forge-runtime";
import { LocalFileStorageLayer } from "./local-file.js";
import { S3StorageLayer } from "./s3.js";

export { LocalFileStorageLayer } from "./local-file.js";
export { S3StorageLayer } from "./s3.js";

const StorageDriverLayer = Layer.unwrap(
  Effect.gen(function* () {
    const driver = yield* Config.String("STORAGE_DRIVER").pipe(Config.withDefault("local"));

    if (driver === "s3") {
      return S3StorageLayer;
    }
    if (driver === "local") {
      return LocalFileStorageLayer;
    }

    return yield* Effect.die(
      new Error(`Unknown STORAGE_DRIVER "${driver}": expected "local" or "s3"`),
    );
  }),
);

export const storageCartridge = cartridgeFromLayer("storage", StorageDriverLayer);
