import { Config, Option, Redacted, Schema } from "effect";
import { authTokenOption } from "../middleware/auth.js";

const PortSchema = Schema.NumberFromString.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
);

const nonEmptyOption = (value: string): Option.Option<string> => {
  const trimmed = value.trim();
  return trimmed.length === 0 ? Option.none() : Option.some(trimmed);
};

export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly databasePath: string;
  readonly staticDir: Option.Option<string>;
  readonly apiToken: Option.Option<Redacted.Redacted<string>>;
}

export const serverConfig: Config.Config<ServerConfig> = Config.all({
  port: Config.schema(PortSchema, "PORT").pipe(Config.withDefault(8787)),
  host: Config.String("HOST").pipe(Config.withDefault("0.0.0.0")),
  databasePath: Config.String("DATABASE_PATH").pipe(Config.withDefault("./data/app.db")),
  staticDir: Config.String("STATIC_DIR").pipe(Config.withDefault(""), Config.map(nonEmptyOption)),
  apiToken: Config.String("API_TOKEN").pipe(Config.withDefault(""), Config.map(authTokenOption)),
});
