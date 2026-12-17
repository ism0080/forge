import { CliError } from "@app/core";
import { Api } from "@app/core/api";
import { projectCliMetadata, projectMcpTools } from "@app/core/capabilities";
import type { CliCommandMetadata, McpToolDefinition } from "@app/core/capabilities";
import { createAppToolHandlers } from "@app/mcp";
import type { AppToolArguments } from "@app/mcp";
import type { ConfigError } from "effect/Config";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";
import type { HttpApi, HttpApiGroup } from "effect/http-api";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Mutable } from "effect/Types";
import { cliError, resolveApiBaseUrl, resolveApiToken } from "../config.js";

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Json);
const decodeJsonRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(JsonRecordSchema));
const decodeJsonValue = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));
const encodePrettyJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json, { space: 2 }));

const RESERVED_FLAGS = new Set([
  "base-url",
  "token",
  "params",
  "query",
  "payload",
  "help",
  "version",
]);
const RESERVED_GROUPS = new Set(["cloud", "mcp"]);

type OptionalStringFlag = Flag.Flag<Option.Option<string>>;
type ProjectedFlags = Record<string, OptionalStringFlag>;
type ProjectedFlagValues = Readonly<Record<string, Option.Option<string>>>;

interface ProjectedEndpoint {
  readonly metadata: CliCommandMetadata;
  readonly definition: McpToolDefinition;
}

interface ProjectedGroup {
  readonly group: string;
  readonly shortName: string;
  readonly endpoints: ReadonlyArray<ProjectedEndpoint>;
}

const optionalStringFlag = (name: string, description: string): OptionalStringFlag =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const pathFlagKey = (name: string): string => `path_${name}`;

const pathParameterFlagName = (name: string): string =>
  RESERVED_FLAGS.has(name) ? `param-${name}` : name;

const baseFlags = () => ({
  baseUrl: optionalStringFlag(
    "base-url",
    "API base URL (defaults to API_BASE_URL or http://localhost:8787)",
  ),
  token: optionalStringFlag("token", "Bearer token (defaults to API_TOKEN)"),
  params: optionalStringFlag("params", "JSON object of path parameters"),
  query: optionalStringFlag("query", "JSON object of query parameters"),
  payload: optionalStringFlag("payload", "JSON payload body"),
});

const readFlag = (flags: ProjectedFlagValues, key: string): Option.Option<string> =>
  flags[key] ?? Option.none<string>();

const groupShortName = (group: string): string => {
  const separator = group.lastIndexOf(".");
  return separator >= 0 ? group.slice(separator + 1) : group;
};

const endpointShortName = (endpoint: string, groupName: string): string => {
  const prefix = `${groupName}.`;
  if (endpoint.startsWith(prefix)) {
    return endpoint.slice(prefix.length);
  }
  const separator = endpoint.lastIndexOf(".");
  return separator >= 0 ? endpoint.slice(separator + 1) : endpoint;
};

const parseOptionalJsonRecord = (
  value: Option.Option<string>,
  label: string,
): Effect.Effect<Option.Option<Readonly<Record<string, Schema.Json>>>, CliError> =>
  Option.match(value, {
    onNone: () => Effect.succeedNone,
    onSome: (raw) =>
      decodeJsonRecord(raw).pipe(
        Effect.asSome,
        Effect.mapError(cliError(`Invalid --${label} JSON object`)),
      ),
  });

const parseOptionalJsonValue = (
  value: Option.Option<string>,
  label: string,
): Effect.Effect<Option.Option<Schema.Json>, CliError> =>
  Option.match(value, {
    onNone: () => Effect.succeedNone,
    onSome: (raw) =>
      decodeJsonValue(raw).pipe(
        Effect.asSome,
        Effect.mapError(cliError(`Invalid --${label} JSON`)),
      ),
  });

const mergePathParameters = (
  base: Option.Option<Readonly<Record<string, Schema.Json>>>,
  flags: ProjectedFlagValues,
  pathParameters: ReadonlyArray<string>,
): Option.Option<Record<string, Schema.Json>> => {
  const params: Mutable<Record<string, Schema.Json>> = {};
  if (Option.isSome(base)) {
    for (const [key, value] of Object.entries(base.value)) {
      params[key] = value;
    }
  }
  for (const name of pathParameters) {
    const value = readFlag(flags, pathFlagKey(name));
    if (Option.isSome(value) && value.value.trim().length > 0) {
      params[name] = value.value;
    }
  }
  return Object.keys(params).length === 0 ? Option.none() : Option.some(params);
};

const buildToolArguments = (
  flags: ProjectedFlagValues,
  definition: McpToolDefinition,
  params: Option.Option<Readonly<Record<string, Schema.Json>>>,
  query: Option.Option<Readonly<Record<string, Schema.Json>>>,
  payload: Option.Option<Schema.Json>,
): Mutable<AppToolArguments> => {
  const args: Mutable<AppToolArguments> = {};
  const mergedParams = mergePathParameters(params, flags, definition.pathParameters);
  if (Option.isSome(mergedParams)) {
    args.params = mergedParams.value;
  }
  if (Option.isSome(query)) {
    args.query = query.value;
  }
  if (Option.isSome(payload)) {
    args.payload = payload.value;
  }
  return args;
};

const errorMessage = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }
  return String(cause);
};

const apiCallError =
  (endpoint: string) =>
  (cause: unknown): CliError =>
    new CliError({
      message: `API request failed for '${endpoint}': ${errorMessage(cause)}`,
      cause,
    });

const writeStdoutLine = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

const executeProjectedEndpoint = (definition: McpToolDefinition, flags: ProjectedFlagValues) =>
  Effect.gen(function* () {
    const baseUrl = yield* resolveApiBaseUrl(readFlag(flags, "baseUrl"));
    const token = yield* resolveApiToken(readFlag(flags, "token"));
    const params = yield* parseOptionalJsonRecord(readFlag(flags, "params"), "params");
    const query = yield* parseOptionalJsonRecord(readFlag(flags, "query"), "query");
    const payload = yield* parseOptionalJsonValue(readFlag(flags, "payload"), "payload");
    const args = buildToolArguments(flags, definition, params, query, payload);

    const toolOptions = Option.match(token, {
      onNone: () => ({ baseUrl, tools: [definition] }),
      onSome: (value) => ({ baseUrl, token: value, tools: [definition] }),
    });
    const handlers = createAppToolHandlers(toolOptions);
    const handler = handlers.get(definition.name);
    if (handler === undefined) {
      return yield* new CliError({ message: `Unknown API endpoint '${definition.name}'` });
    }

    const result = yield* Effect.tryPromise({
      try: () => handler.execute(args),
      catch: apiCallError(definition.name),
    });
    const formatted = encodePrettyJson(result);
    yield* Effect.sync(() => writeStdoutLine(formatted));
  });

type ApiCommand = Command.Command<string, {}, {}, CliError | ConfigError, never>;

const makeProjectedCommand = (groupName: string, endpoint: ProjectedEndpoint): ApiCommand => {
  const { metadata, definition } = endpoint;
  const flags: ProjectedFlags = {};
  for (const [key, value] of Object.entries(baseFlags())) {
    flags[key] = value;
  }
  for (const parameter of definition.pathParameters) {
    flags[pathFlagKey(parameter)] = optionalStringFlag(
      pathParameterFlagName(parameter),
      `Path parameter '${parameter}'`,
    );
  }
  const commandName = endpointShortName(metadata.endpoint, groupName);
  return Command.make(commandName, flags, (values) =>
    executeProjectedEndpoint(definition, values),
  ).pipe(Command.withDescription(metadata.description));
};

const collectEndpoints = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyArray<ProjectedEndpoint> => {
  const definitionsByName = new Map<string, McpToolDefinition>();
  for (const definition of projectMcpTools(api)) {
    definitionsByName.set(definition.name, definition);
  }
  const endpoints: Array<ProjectedEndpoint> = [];
  for (const metadata of projectCliMetadata(api)) {
    const definition = definitionsByName.get(metadata.endpoint);
    if (definition !== undefined) {
      endpoints.push({ metadata, definition });
    }
  }
  return endpoints;
};

const groupEndpoints = (
  endpoints: ReadonlyArray<ProjectedEndpoint>,
): ReadonlyArray<ProjectedGroup> => {
  const groups = new Map<
    string,
    { readonly shortName: string; readonly endpoints: Array<ProjectedEndpoint> }
  >();
  for (const endpoint of endpoints) {
    const group = endpoint.metadata.group;
    let entry = groups.get(group);
    if (entry === undefined) {
      entry = { shortName: groupShortName(group), endpoints: [] };
      groups.set(group, entry);
    }
    entry.endpoints.push(endpoint);
  }
  const result: Array<ProjectedGroup> = [];
  for (const [group, entry] of groups) {
    result.push({ group, shortName: entry.shortName, endpoints: entry.endpoints });
  }
  return result;
};

const commandNameForGroup = (shortName: string, usedNames: Set<string>): string => {
  const baseName = RESERVED_GROUPS.has(shortName) ? `api-${shortName}` : shortName;
  let candidate = baseName;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    candidate = `${baseName}-${suffix}`;
    suffix += 1;
  }
  usedNames.add(candidate);
  return candidate;
};

export const buildProjectedApiCommandsFor = <
  Id extends string,
  Groups extends HttpApiGroup.Constraint,
>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyArray<ApiCommand> => {
  const groups = groupEndpoints(collectEndpoints(api));
  const usedNames = new Set<string>();
  const commands: Array<ApiCommand> = [];
  for (const group of groups) {
    const commandName = commandNameForGroup(group.shortName, usedNames);
    const subcommands = group.endpoints.map((endpoint) =>
      makeProjectedCommand(group.shortName, endpoint),
    );
    commands.push(
      Command.make(commandName).pipe(
        Command.withDescription(`API operations for ${group.shortName}`),
        Command.withSubcommands(subcommands),
      ),
    );
  }
  return commands;
};

export const buildProjectedApiCommands = (): ReadonlyArray<ApiCommand> =>
  buildProjectedApiCommandsFor(Api);
