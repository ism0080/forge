import type { CliError } from "@ism0080/forge-core";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { cliError } from "./config.js";

export const collectFiles = (
  root: string,
): Effect.Effect<Array<string>, CliError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const out: Array<string> = [];
    const entries = yield* fs
      .readDirectory(root)
      .pipe(Effect.mapError(cliError("Unable to collect files")));
    for (const entry of entries) {
      const name = path.basename(entry);
      if (name === "node_modules" || name.startsWith(".")) {
        continue;
      }
      const fullPath = path.join(root, entry);
      const stat = yield* fs
        .stat(fullPath)
        .pipe(Effect.mapError(cliError(`Unable to stat path ${fullPath}`)));
      if (stat.type === "Directory") {
        const nested = yield* collectFiles(fullPath);
        out.push(...nested);
      } else if (stat.type === "File") {
        out.push(fullPath);
      }
    }
    return out;
  });

export const readMigrations = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const files = (yield* collectFiles(directory))
      .filter((file) => path.basename(file) === "migration.sql" || file.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    return yield* Effect.forEach(files, (file) =>
      Effect.gen(function* () {
        const sql = yield* fs
          .readFileString(file)
          .pipe(Effect.mapError(cliError(`Unable to read migration ${file}`)));
        const relative = path.relative(directory, file).replaceAll("\\", "/");
        const id = relative.endsWith("/migration.sql")
          ? relative.slice(0, -"/migration.sql".length)
          : relative;
        return {
          id,
          sql,
        };
      }),
    );
  });
