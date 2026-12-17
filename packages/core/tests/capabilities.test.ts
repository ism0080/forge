import { describe, expect, it } from "vitest";
import { Predicate, Schema } from "effect";
import { HttpApi } from "effect/http-api";
import { Api } from "../src/api.js";
import { projectCliMetadata, projectMcpTools } from "../src/capabilities.js";
import type { JsonSchemaObject } from "../src/capabilities.js";

interface EndpointIdentity {
  readonly group: string;
  readonly endpoint: string;
  readonly method: string;
  readonly path: string;
}

const decodeJson = Schema.decodeUnknownSync(Schema.Json);

const collectEndpoints = (): ReadonlyArray<EndpointIdentity> => {
  const endpoints: Array<EndpointIdentity> = [];
  HttpApi.reflect(Api, {
    onGroup() {},
    onEndpoint({ group, endpoint }) {
      endpoints.push({
        group: group.identifier,
        endpoint: endpoint.identifier,
        method: endpoint.method,
        path: endpoint.path,
      });
    },
  });
  return endpoints;
};

const expectValidObjectSchema = (schema: JsonSchemaObject): void => {
  expect(schema.type).toBe("object");
  expect(Predicate.isObject(schema.properties)).toBe(true);
  expect(Array.isArray(schema.required)).toBe(true);
  for (const value of Object.values(schema.properties)) {
    expect(Predicate.isObject(value)).toBe(true);
  }
  expect(() => decodeJson(schema)).not.toThrow();
};

describe("capability projection", () => {
  it("projects one MCP tool for every API endpoint", () => {
    const endpoints = collectEndpoints();
    const tools = projectMcpTools(Api);

    expect(tools).toHaveLength(endpoints.length);
    expect(new Set(tools.map((tool) => tool.name))).toEqual(
      new Set(endpoints.map((endpoint) => endpoint.endpoint)),
    );
  });

  it("produces valid object JSON Schemas and non-empty descriptions for MCP tools", () => {
    for (const tool of projectMcpTools(Api)) {
      expect(tool.description.trim().length).toBeGreaterThan(0);
      expect(tool.title.trim().length).toBeGreaterThan(0);
      expect(tool.method.length).toBeGreaterThan(0);
      expect(tool.path.length).toBeGreaterThan(0);
      expect(tool.successStatuses.length).toBeGreaterThan(0);
      expectValidObjectSchema(tool.inputSchema);
      expectValidObjectSchema(tool.outputSchema);
    }
  });

  it("projects CLI metadata matching every API group and endpoint", () => {
    const endpoints = collectEndpoints();
    const commands = projectCliMetadata(Api);

    expect(commands).toHaveLength(endpoints.length);
    for (const endpoint of endpoints) {
      const command = commands.find((candidate) => candidate.name === endpoint.endpoint);
      expect(command).toBeDefined();
      if (command === undefined) {
        throw new Error(`missing command for ${endpoint.endpoint}`);
      }
      expect(command.group).toBe(endpoint.group);
      expect(command.method).toBe(endpoint.method);
      expect(command.path).toBe(endpoint.path);
      expect(command.description.trim().length).toBeGreaterThan(0);
      expectValidObjectSchema(command.inputSchema);
      expectValidObjectSchema(command.outputSchema);
    }
  });

  it("marks endpoints with payloads", () => {
    const commands = projectCliMetadata(Api);
    const create = commands.find((command) => command.name === "notes.create");
    const list = commands.find((command) => command.name === "notes.list");
    const update = commands.find((command) => command.name === "notes.update");

    expect(create?.hasPayload).toBe(true);
    expect(update?.hasPayload).toBe(true);
    expect(list?.hasPayload).toBe(false);
  });
});
