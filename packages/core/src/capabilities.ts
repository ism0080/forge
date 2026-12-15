import { Context, Option, Predicate, Schema } from "effect";
import type { JsonSchema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiSchema, OpenApi } from "effect/http-api";
import type { HttpApiGroup } from "effect/http-api";
import type { Mutable } from "effect/Types";

const JsonSchemaPropertySchema = Schema.Record(Schema.String, Schema.Json);

const JsonSchemaObjectSchema = Schema.Struct({
  type: Schema.Literal("object"),
  properties: Schema.Record(Schema.String, JsonSchemaPropertySchema),
  required: Schema.Array(Schema.String),
  additionalProperties: Schema.optional(Schema.Boolean),
  $defs: Schema.optional(Schema.Record(Schema.String, JsonSchemaPropertySchema)),
});

export type JsonSchemaObject = Schema.Schema.Type<typeof JsonSchemaObjectSchema>;

export type McpOutputMode = "body" | "result" | "none";
export type McpOutputEncoding = "json" | "text" | "base64" | "none";
export type McpPayloadEncoding = "json" | "base64" | "none";

export interface McpToolDefinition {
  readonly name: string;
  readonly endpoint: string;
  readonly group: string;
  readonly method: string;
  readonly path: string;
  readonly pathParameters: ReadonlyArray<string>;
  readonly queryParameters: ReadonlyArray<string>;
  readonly payloadFields: ReadonlyArray<string>;
  readonly payloadEncoding: McpPayloadEncoding;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly outputMode: McpOutputMode;
  readonly outputEncoding: McpOutputEncoding;
  readonly successStatuses: ReadonlyArray<number>;
  readonly errorStatuses: ReadonlyArray<number>;
}

export interface CliCommandMetadata {
  readonly name: string;
  readonly endpoint: string;
  readonly group: string;
  readonly method: string;
  readonly path: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly hasPayload: boolean;
  readonly successStatuses: ReadonlyArray<number>;
  readonly errorStatuses: ReadonlyArray<number>;
}

interface EndpointReflection {
  readonly group: HttpApiGroup.Top;
  readonly endpoint: HttpApiEndpoint.Top;
  readonly mergedAnnotations: Context.Context<never>;
  readonly successes: ReadonlyMap<number, readonly [Schema.Top, ...Array<Schema.Top>]>;
  readonly errors: ReadonlyMap<number, readonly [Schema.Top, ...Array<Schema.Top>]>;
}

interface OutputSchemaProjection {
  readonly outputSchema: JsonSchemaObject;
  readonly outputMode: McpOutputMode;
  readonly outputEncoding: McpOutputEncoding;
}

interface ProjectedEndpoint {
  readonly mcp: McpToolDefinition;
  readonly cli: CliCommandMetadata;
}

const EMPTY_OBJECT_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
};

const decodeJsonSchemaObject = (schema: JsonSchema.JsonSchema): JsonSchemaObject =>
  Schema.decodeUnknownSync(JsonSchemaObjectSchema)(schema);

const withDefinitions = (
  schema: JsonSchema.JsonSchema,
  definitions: JsonSchema.Definitions,
): JsonSchema.JsonSchema => {
  const root: JsonSchema.JsonSchema = { ...schema };
  if (Object.keys(definitions).length > 0) {
    root.$defs = definitions;
  }
  return root;
};

const schemaObjectFrom = (schema: Schema.Top): JsonSchemaObject => {
  const document = Schema.toJsonSchemaDocument(schema);
  return decodeJsonSchemaObject(withDefinitions(document.schema, document.definitions));
};

const isJsonSchemaObject = (schema: JsonSchema.JsonSchema): boolean => {
  const type = schema.type;
  return Predicate.isString(type) && type === "object";
};

const isBase64JsonSchema = (schema: JsonSchema.JsonSchema): boolean => {
  const contentEncoding = schema.contentEncoding;
  const format = schema.format;
  return (
    (Predicate.isString(contentEncoding) && contentEncoding === "base64") ||
    (Predicate.isString(format) && format === "byte")
  );
};

const schemaPropertyNames = (schema: Schema.Top | undefined): ReadonlyArray<string> => {
  if (schema === undefined) {
    return [];
  }
  const document = Schema.toJsonSchemaDocument(schema);
  const properties = document.schema.properties;
  if (!Predicate.isObject(properties)) {
    return [];
  }
  const names: Array<string> = [];
  for (const name of Object.keys(properties)) {
    names.push(name);
  }
  return names;
};

const pathParameterNames = (path: string): ReadonlyArray<string> => {
  const names: Array<string> = [];
  const pattern = /:([A-Za-z0-9_]+)/g;
  let match = pattern.exec(path);
  while (match !== null) {
    const name = match[1];
    if (name !== undefined) {
      names.push(name);
    }
    match = pattern.exec(path);
  }
  return names;
};

const payloadEncodingFor = (schema: Schema.Top | undefined): McpPayloadEncoding => {
  if (schema === undefined) {
    return "none";
  }
  const document = Schema.toJsonSchemaDocument(schema);
  return isBase64JsonSchema(document.schema) ? "base64" : "json";
};

const buildOutputSchema = (schema: Schema.Top | undefined): OutputSchemaProjection => {
  if (schema === undefined) {
    return {
      outputSchema: EMPTY_OBJECT_SCHEMA,
      outputMode: "none",
      outputEncoding: "none",
    };
  }

  const document = Schema.toJsonSchemaDocument(schema);
  if (isJsonSchemaObject(document.schema)) {
    return {
      outputSchema: decodeJsonSchemaObject(withDefinitions(document.schema, document.definitions)),
      outputMode: "body",
      outputEncoding: "json",
    };
  }

  const wrapped: JsonSchema.JsonSchema = {
    type: "object",
    properties: { result: document.schema },
    required: ["result"],
    additionalProperties: false,
  };
  const schemaType = document.schema.type;
  const outputEncoding: McpOutputEncoding = isBase64JsonSchema(document.schema)
    ? "base64"
    : Predicate.isString(schemaType) && schemaType === "string"
      ? "text"
      : "json";
  return {
    outputSchema: decodeJsonSchemaObject(withDefinitions(wrapped, document.definitions)),
    outputMode: "result",
    outputEncoding,
  };
};

const combineSchemas = (schemas: ReadonlyArray<Schema.Top>): Schema.Top | undefined => {
  let combined: Schema.Top | undefined = undefined;
  for (const schema of schemas) {
    combined = combined === undefined ? schema : Schema.Union([combined, schema]);
  }
  return combined;
};

const payloadSchemaFor = (endpoint: HttpApiEndpoint.Top): Schema.Top | undefined => {
  const schemas: Array<Schema.Top> = [];
  for (const entry of endpoint.payload.values()) {
    for (const schema of entry.schemas) {
      schemas.push(schema);
    }
  }
  return combineSchemas(schemas);
};

const successSchemaFor = (
  successes: ReadonlyMap<number, readonly [Schema.Top, ...Array<Schema.Top>]>,
): Schema.Top | undefined => {
  const contentSchemas: Array<Schema.Top> = [];
  for (const schemas of successes.values()) {
    for (const schema of schemas) {
      const body = HttpApiSchema.isWithHeaders(schema) ? schema.schema : schema;
      if (HttpApiSchema.isNoContent(body.ast)) {
        continue;
      }
      contentSchemas.push(body);
    }
  }
  return combineSchemas(contentSchemas);
};

const statusesFrom = (
  responses: ReadonlyMap<number, readonly [Schema.Top, ...Array<Schema.Top>]>,
): ReadonlyArray<number> => {
  const statuses: Array<number> = [];
  for (const status of responses.keys()) {
    statuses.push(status);
  }
  return statuses;
};

const descriptionFor = (input: EndpointReflection): string => {
  const description = Option.getOrUndefined(
    Context.getOption(input.mergedAnnotations, OpenApi.Description),
  );
  if (description !== undefined) {
    return description;
  }
  const summary = Option.getOrUndefined(
    Context.getOption(input.mergedAnnotations, OpenApi.Summary),
  );
  if (summary !== undefined) {
    return summary;
  }
  return `${input.endpoint.method} ${input.endpoint.path} (${input.endpoint.identifier})`;
};

const titleFor = (input: EndpointReflection): string => {
  const summary = Option.getOrUndefined(
    Context.getOption(input.mergedAnnotations, OpenApi.Summary),
  );
  return summary ?? input.endpoint.identifier;
};

const projectEndpoint = (input: EndpointReflection): ProjectedEndpoint => {
  const { endpoint, group } = input;
  const payloadSchema = payloadSchemaFor(endpoint);
  const inputFields: Mutable<Schema.Struct.Fields> = {};
  if (endpoint.params !== undefined) {
    inputFields.params = endpoint.params;
  }
  if (endpoint.query !== undefined) {
    inputFields.query = endpoint.query;
  }
  if (payloadSchema !== undefined) {
    inputFields.payload = payloadSchema;
  }

  const inputSchema =
    Object.keys(inputFields).length === 0
      ? EMPTY_OBJECT_SCHEMA
      : schemaObjectFrom(Schema.Struct(inputFields));
  const output = buildOutputSchema(successSchemaFor(input.successes));
  const description = descriptionFor(input);
  const successStatuses = statusesFrom(input.successes);
  const errorStatuses = statusesFrom(input.errors);

  return {
    mcp: {
      name: endpoint.identifier,
      endpoint: endpoint.identifier,
      group: group.identifier,
      method: endpoint.method,
      path: endpoint.path,
      pathParameters: pathParameterNames(endpoint.path),
      queryParameters: schemaPropertyNames(endpoint.query),
      payloadFields: schemaPropertyNames(payloadSchema),
      payloadEncoding: payloadEncodingFor(payloadSchema),
      title: titleFor(input),
      description,
      inputSchema,
      outputSchema: output.outputSchema,
      outputMode: output.outputMode,
      outputEncoding: output.outputEncoding,
      successStatuses,
      errorStatuses,
    },
    cli: {
      name: endpoint.identifier,
      endpoint: endpoint.identifier,
      group: group.identifier,
      method: endpoint.method,
      path: endpoint.path,
      description,
      inputSchema,
      outputSchema: output.outputSchema,
      hasPayload: payloadSchema !== undefined,
      successStatuses,
      errorStatuses,
    },
  };
};

const projectEndpoints = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyArray<ProjectedEndpoint> => {
  const endpoints: Array<ProjectedEndpoint> = [];
  HttpApi.reflect(api, {
    onGroup() {},
    onEndpoint(input) {
      endpoints.push(projectEndpoint(input));
    },
  });
  return endpoints;
};

export const projectMcpTools = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyArray<McpToolDefinition> => {
  const tools: Array<McpToolDefinition> = [];
  for (const projected of projectEndpoints(api)) {
    tools.push(projected.mcp);
  }
  return tools;
};

export const projectCliMetadata = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyArray<CliCommandMetadata> => {
  const commands: Array<CliCommandMetadata> = [];
  for (const projected of projectEndpoints(api)) {
    commands.push(projected.cli);
  }
  return commands;
};
