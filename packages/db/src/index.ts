import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";

export { notes } from "./schema.js";

export interface SqlMigration {
  readonly id: string;
  readonly sql: string;
}

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const SQL_EXTENSION = ".sql";

export const loadMigrations = (): ReadonlyArray<SqlMigration> => {
  const fileNames = readdirSync(MIGRATIONS_DIR).filter((fileName) =>
    fileName.endsWith(SQL_EXTENSION),
  );
  fileNames.sort();
  const migrations: Array<SqlMigration> = [];
  for (const fileName of fileNames) {
    migrations.push({
      id: fileName.slice(0, -SQL_EXTENSION.length),
      sql: readFileSync(join(MIGRATIONS_DIR, fileName), "utf8"),
    });
  }
  return migrations;
};
