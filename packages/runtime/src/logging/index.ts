import { Config, Effect, Layer, Logger, LogLevel, References } from "effect";

export type LogFormat = "pretty" | "json";

export interface LoggingConfig {
  readonly level: LogLevel.LogLevel;
  readonly format: LogFormat;
}

export interface LoggingConfigOverrides {
  readonly logLevel?: string | undefined;
  readonly logFormat?: string | undefined;
  readonly nodeEnv?: string | undefined;
}

const LOG_LEVELS: ReadonlyMap<string, LogLevel.LogLevel> = new Map([
  ["debug", "Debug"],
  ["info", "Info"],
  ["warning", "Warn"],
  ["error", "Error"],
  ["none", "None"],
]);

export const parseLogLevel = (value: string | undefined): LogLevel.LogLevel => {
  const normalized = (value ?? "").trim().toLowerCase();
  return LOG_LEVELS.get(normalized) ?? "Info";
};

export const parseLogFormat = (
  value: string | undefined,
  nodeEnv: string | undefined,
): LogFormat => {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "json") {
    return "json";
  }
  if (normalized === "pretty") {
    return "pretty";
  }
  return (nodeEnv ?? "").trim().toLowerCase() === "production" ? "json" : "pretty";
};

const loggerForFormat = (format: LogFormat): Logger.Logger<unknown, void> =>
  format === "json" ? Logger.consoleJson : Logger.consolePretty();

export const makeLoggingConfigLayer = (
  overrides: LoggingConfigOverrides = {},
): Layer.Layer<never> => {
  const level = parseLogLevel(overrides.logLevel);
  const format = parseLogFormat(overrides.logFormat, overrides.nodeEnv);
  const loggers = Logger.layer([loggerForFormat(format)]);
  const minimumLevel = Layer.succeed(References.MinimumLogLevel, level);
  return Layer.merge(loggers, minimumLevel);
};

const readConfigString = (name: string, fallback: string) =>
  Config.String(name).pipe(
    Config.withDefault(fallback),
    Effect.orElseSucceed(() => fallback),
  );

export const LogLevelConfigLayer: Layer.Layer<never> = Layer.unwrap(
  Effect.gen(function* () {
    const logLevel = yield* readConfigString("LOG_LEVEL", "info");
    const logFormat = yield* readConfigString("LOG_FORMAT", "");
    const nodeEnv = yield* readConfigString("NODE_ENV", "");
    return makeLoggingConfigLayer({ logLevel, logFormat, nodeEnv });
  }),
);

export const LoggingLayer: Layer.Layer<never> = LogLevelConfigLayer;
