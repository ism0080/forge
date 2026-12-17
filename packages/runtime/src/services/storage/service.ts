import { StorageError, StorageNotFoundError } from "@app/core";
import { Context, Effect } from "effect";

export const cleanStorageKey = (key: string): string =>
  key
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    .join("/");

export const normalizeStoragePrefix = (prefix: string): string => {
  if (prefix.length === 0) {
    return "";
  }
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
};

export interface StorageApi {
  readonly putObject: (
    key: string,
    body: Uint8Array,
    contentType?: string,
  ) => Effect.Effect<void, StorageError>;
  readonly getObject: (
    key: string,
  ) => Effect.Effect<Uint8Array, StorageError | StorageNotFoundError>;
  readonly listKeys: (prefix: string) => Effect.Effect<ReadonlyArray<string>, StorageError>;
  readonly deletePrefix: (prefix: string) => Effect.Effect<void, StorageError>;
}

export class StorageService extends Context.Service<StorageService, StorageApi>()(
  "app/StorageService",
) {}
