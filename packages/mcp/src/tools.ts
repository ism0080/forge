import { Api } from "@ism0080/forge-core/api";
import { projectMcpTools } from "@ism0080/forge-core/capabilities";
import type { McpToolDefinition } from "@ism0080/forge-core/capabilities";
import { Effect, Option, Predicate, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import type { Mutable } from "effect/Types";

export interface ForgeMcpFetchRequest {
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

export type ForgeMcpFetch = (url: string, request: ForgeMcpFetchRequest) => Promise<Response>;

export interface ForgeMcpToolOptions {
  readonly baseUrl: string;
  readonly siteId?: string;
  readonly tools?: ReadonlyArray<McpToolDefinition>;
  readonly fetch?: ForgeMcpFetch;
}

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Json);
const JsonFromJsonString = Schema.fromJsonString(Schema.Json);
const encodeJson = Schema.encodeSync(JsonFromJsonString);
const decodeJson = Schema.decodeUnknownSync(JsonFromJsonString);

const ToolArgumentsSchema = Schema.Struct({
  params: Schema.optional(JsonRecordSchema),
  query: Schema.optional(JsonRecordSchema),
  payload: Schema.optional(Schema.Json),
});

export type ForgeToolArguments = Schema.Schema.Type<typeof ToolArgumentsSchema>;

export type ForgeToolStructuredContent = Schema.JsonObject;

export interface ForgeMcpToolHandler {
  readonly definition: McpToolDefinition;
  readonly execute: (args: ForgeToolArguments) => Promise<ForgeToolStructuredContent>;
}

export const decodeForgeToolArguments = (value: Schema.Json): Option.Option<ForgeToolArguments> =>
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
  request: ForgeMcpFetchRequest,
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

const defaultFetch: ForgeMcpFetch = async (url, request) => {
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
  siteId: string,
): string => {
  let path = definition.path;
  if (path.includes("*") && siteId.length > 0) {
    path = path.replace("*", `${encodeURIComponent(siteId)}/`);
  }
  for (const name of definition.pathParameters) {
    path = path.replaceAll(`:${name}`, requiredPathParameter(params, name));
  }
  return path;
};

const buildQuery = (
  definition: McpToolDefinition,
  args: ForgeToolArguments,
  siteId: string,
): string => {
  const query = args.query ?? {};
  const search = new URLSearchParams();
  const expectsSiteId = definition.queryParameters.includes("siteId");
  const providedSiteId = query.siteId;
  if (
    expectsSiteId &&
    (providedSiteId === undefined || providedSiteId === null) &&
    siteId.length > 0
  ) {
    search.set("siteId", siteId);
  }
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

const withDefaultPayloadSiteId = (
  definition: McpToolDefinition,
  payload: Schema.Json,
  siteId: string,
): Schema.Json => {
  if (siteId.length === 0 || !definition.payloadFields.includes("siteId")) {
    return payload;
  }
  const decoded = Schema.decodeUnknownOption(JsonRecordSchema)(payload);
  if (Option.isNone(decoded)) {
    return payload;
  }
  const current = decoded.value.siteId;
  if (current !== undefined && current !== null) {
    return payload;
  }
  return { ...decoded.value, siteId };
};

const buildRequestBody = (
  definition: McpToolDefinition,
  payload: Schema.Json | undefined,
  siteId: string,
): BuiltRequestBody => {
  if (payload === undefined || definition.payloadEncoding === "none") {
    return { value: undefined, contentType: undefined };
  }
  if (definition.payloadEncoding === "base64") {
    if (!Predicate.isString(payload)) {
      throw new Error(`Tool '${definition.name}' expects a base64 string payload`);
    }
    return {
      value: new Uint8Array(Buffer.from(payload, "base64")),
      contentType: "application/octet-stream",
    };
  }
  return {
    value: encodeJson(withDefaultPayloadSiteId(definition, payload, siteId)),
    contentType: "application/json",
  };
};

const decodeResponse = async (
  definition: McpToolDefinition,
  response: Response,
): Promise<Schema.Json> => {
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Forge request failed with HTTP ${response.status}: ${text}`);
  }
  if (definition.outputMode === "none") {
    await response.text();
    return null;
  }
  if (definition.outputEncoding === "base64") {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return Buffer.from(bytes).toString("base64");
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
): ForgeToolStructuredContent => {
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
  readonly siteId: string;
  readonly fetch: ForgeMcpFetch;
}

const dispatchDefinition = async (
  runtime: ToolRuntime,
  definition: McpToolDefinition,
  args: ForgeToolArguments,
): Promise<ForgeToolStructuredContent> => {
  const params = args.params ?? {};
  const path = substitutePath(definition, params, runtime.siteId);
  const query = buildQuery(definition, args, runtime.siteId);
  const url = `${runtime.baseUrl}${path}${query}`;
  const request: Mutable<ForgeMcpFetchRequest> = { method: definition.method };
  const requestBody = buildRequestBody(definition, args.payload, runtime.siteId);
  if (requestBody.value !== undefined) {
    request.body = requestBody.value;
  }
  if (requestBody.contentType !== undefined) {
    request.headers = { "content-type": requestBody.contentType };
  }
  const response = await runtime.fetch(url, request);
  const result = await decodeResponse(definition, response);
  return toStructuredContent(definition, result);
};

export const createForgeToolHandlers = (
  options: ForgeMcpToolOptions,
): ReadonlyMap<string, ForgeMcpToolHandler> => {
  const runtime: ToolRuntime = {
    baseUrl: normalizeBaseUrl(options.baseUrl),
    siteId: options.siteId ?? "",
    fetch: options.fetch ?? defaultFetch,
  };
  const definitions = options.tools ?? projectMcpTools(Api);
  const handlers = new Map<string, ForgeMcpToolHandler>();
  for (const definition of definitions) {
    handlers.set(definition.name, {
      definition,
      execute: (args) => dispatchDefinition(runtime, definition, args),
    });
  }
  return handlers;
};
