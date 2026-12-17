import { Api } from "@app/core/api";
import { projectMcpTools } from "@app/core/capabilities";
import type { McpToolDefinition } from "@app/core/capabilities";
import { Effect, Option, Predicate, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import type { Mutable } from "effect/Types";

export interface AppMcpFetchRequest {
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

export type AppMcpFetch = (url: string, request: AppMcpFetchRequest) => Promise<Response>;

export interface AppMcpToolOptions {
  readonly baseUrl: string;
  readonly token?: string;
  readonly tools?: ReadonlyArray<McpToolDefinition>;
  readonly fetch?: AppMcpFetch;
}

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Json);
const JsonFromJsonString = Schema.fromJsonString(Schema.Json);
const encodeJson = Schema.encodeSync(JsonFromJsonString);
const decodeJson = Schema.decodeUnknownSync(JsonFromJsonString);

const decodeBase64Bytes = (value: string): Uint8Array => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

const encodeBase64Bytes = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

const ToolArgumentsSchema = Schema.Struct({
  params: Schema.optional(JsonRecordSchema),
  query: Schema.optional(JsonRecordSchema),
  payload: Schema.optional(Schema.Json),
});

export type AppToolArguments = Schema.Schema.Type<typeof ToolArgumentsSchema>;

export type AppToolStructuredContent = Schema.JsonObject;

export interface AppMcpToolHandler {
  readonly definition: McpToolDefinition;
  readonly execute: (args: AppToolArguments) => Promise<AppToolStructuredContent>;
}

export const decodeAppToolArguments = (value: Schema.Json): Option.Option<AppToolArguments> =>
  Schema.decodeUnknownOption(ToolArgumentsSchema)(value);

const HttpMethodSchema = Schema.Literals([
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
  "HEAD",
  "OPTIONS",
  "TRACE",
  "QUERY",
]);

const httpClientLayer = FetchHttpClient.layer;

const buildHttpRequest = (
  url: string,
  request: AppMcpFetchRequest,
): HttpClientRequest.HttpClientRequest => {
  const method = Schema.decodeUnknownSync(HttpMethodSchema)(request.method);
  let httpRequest = HttpClientRequest.make(method)(url);
  if (request.body !== undefined) {
    httpRequest = Predicate.isString(request.body)
      ? HttpClientRequest.bodyText(httpRequest, request.body)
      : HttpClientRequest.bodyUint8Array(httpRequest, request.body);
  }
  if (request.headers !== undefined) {
    for (const [key, value] of Object.entries(request.headers)) {
      httpRequest = HttpClientRequest.setHeader(httpRequest, key, value);
    }
  }
  return httpRequest;
};

const defaultFetch: AppMcpFetch = async (url, request) => {
  const response = await Effect.runPromise(
    HttpClient.execute(buildHttpRequest(url, request)).pipe(Effect.provide(httpClientLayer)),
  );
  const webResponse = HttpClientResponse.toWeb(response);
  if (Option.isNone(webResponse)) {
    throw new Error("HTTP response could not be converted to a web Response");
  }
  return webResponse.value;
};

const normalizeBaseUrl = (baseUrl: string): string => baseUrl.replace(/\/+$/, "");

const encodeQueryValue = (value: Schema.Json): string => {
  if (Predicate.isString(value)) {
    return value;
  }
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
    return String(value);
  }
  return encodeJson(value);
};

const requiredPathParameter = (
  params: Readonly<Record<string, Schema.Json>>,
  name: string,
): string => {
  const value = params[name];
  if (Predicate.isString(value)) {
    return encodeURIComponent(value);
  }
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
    return encodeURIComponent(String(value));
  }
  throw new Error(`Missing path parameter '${name}'`);
};

const substitutePath = (
  definition: McpToolDefinition,
  params: Readonly<Record<string, Schema.Json>>,
): string => {
  let path = definition.path;
  for (const name of definition.pathParameters) {
    path = path.replaceAll(`:${name}`, requiredPathParameter(params, name));
  }
  return path;
};

const buildQuery = (args: AppToolArguments): string => {
  const query = args.query ?? {};
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) {
      continue;
    }
    search.set(key, encodeQueryValue(value));
  }
  const serialized = search.toString();
  return serialized.length > 0 ? `?${serialized}` : "";
};

interface BuiltRequestBody {
  readonly value: string | Uint8Array | undefined;
  readonly contentType: string | undefined;
}

const buildRequestBody = (
  definition: McpToolDefinition,
  payload: Schema.Json | undefined,
): BuiltRequestBody => {
  if (payload === undefined || definition.payloadEncoding === "none") {
    return { value: undefined, contentType: undefined };
  }
  if (definition.payloadEncoding === "base64") {
    if (!Predicate.isString(payload)) {
      throw new Error(`Tool '${definition.name}' expects a base64 string payload`);
    }
    return {
      value: decodeBase64Bytes(payload),
      contentType: "application/octet-stream",
    };
  }
  return {
    value: encodeJson(payload),
    contentType: "application/json",
  };
};

const decodeResponse = async (
  definition: McpToolDefinition,
  response: Response,
): Promise<Schema.Json> => {
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`App request failed with HTTP ${response.status}: ${text}`);
  }
  if (definition.outputMode === "none") {
    await response.text();
    return null;
  }
  if (definition.outputEncoding === "base64") {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return encodeBase64Bytes(bytes);
  }
  const text = await response.text();
  if (definition.outputEncoding === "text") {
    return text;
  }
  if (text.length === 0) {
    return null;
  }
  return decodeJson(text);
};

const toStructuredContent = (
  definition: McpToolDefinition,
  result: Schema.Json,
): AppToolStructuredContent => {
  if (definition.outputMode === "none") {
    return {};
  }
  if (definition.outputMode === "result") {
    return { result };
  }
  return Schema.decodeUnknownSync(JsonRecordSchema)(result);
};

interface ToolRuntime {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetch: AppMcpFetch;
}

const dispatchDefinition = async (
  runtime: ToolRuntime,
  definition: McpToolDefinition,
  args: AppToolArguments,
): Promise<AppToolStructuredContent> => {
  const params = args.params ?? {};
  const path = substitutePath(definition, params);
  const query = buildQuery(args);
  const url = `${runtime.baseUrl}${path}${query}`;
  const request: Mutable<AppMcpFetchRequest> = { method: definition.method };
  const requestBody = buildRequestBody(definition, args.payload);
  if (requestBody.value !== undefined) {
    request.body = requestBody.value;
  }
  const authorization = runtime.token.length > 0 ? `Bearer ${runtime.token}` : undefined;
  if (requestBody.contentType !== undefined && authorization !== undefined) {
    request.headers = {
      "content-type": requestBody.contentType,
      authorization,
    };
  } else if (requestBody.contentType !== undefined) {
    request.headers = { "content-type": requestBody.contentType };
  } else if (authorization !== undefined) {
    request.headers = { authorization };
  }
  const response = await runtime.fetch(url, request);
  const result = await decodeResponse(definition, response);
  return toStructuredContent(definition, result);
};

export const createAppToolHandlers = (
  options: AppMcpToolOptions,
): ReadonlyMap<string, AppMcpToolHandler> => {
  const runtime: ToolRuntime = {
    baseUrl: normalizeBaseUrl(options.baseUrl),
    token: options.token ?? "",
    fetch: options.fetch ?? defaultFetch,
  };
  const definitions = options.tools ?? projectMcpTools(Api);
  const handlers = new Map<string, AppMcpToolHandler>();
  for (const definition of definitions) {
    handlers.set(definition.name, {
      definition,
      execute: (args) => dispatchDefinition(runtime, definition, args),
    });
  }
  return handlers;
};
