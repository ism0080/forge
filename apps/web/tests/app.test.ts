import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import forgeConfig from "../forge.json" with { type: "json" };
import { notes } from "../src/db/schema.js";
import { cn } from "../src/lib/utils.js";

describe("cn", () => {
  it("joins class names", () => {
    expect(cn("flex", "items-center")).toBe("flex items-center");
  });

  it("resolves conflicting Tailwind utilities", () => {
    expect(cn("px-2 py-1", "px-4")).toBe("py-1 px-4");
  });

  it("supports nested and undefined values", () => {
    expect(cn("text-sm", ["font-bold", undefined])).toBe("text-sm font-bold");
  });
});

describe("notes table schema", () => {
  it("uses the expected table name", () => {
    expect(getTableName(notes)).toBe("notes");
  });

  it("declares the managed and body columns", () => {
    const columns = getTableColumns(notes);

    expect(Object.keys(columns)).toEqual(["id", "version", "createdAt", "updatedAt", "body"]);
    expect(columns.id.name).toBe("id");
    expect(columns.id.primary).toBe(true);
    expect(columns.version.name).toBe("version");
    expect(columns.version.notNull).toBe(true);
    expect(columns.version.hasDefault).toBe(true);
    expect(columns.version.default).toBe(1);
    expect(columns.createdAt.name).toBe("created_at");
    expect(columns.createdAt.notNull).toBe(true);
    expect(columns.updatedAt.name).toBe("updated_at");
    expect(columns.updatedAt.notNull).toBe(true);
    expect(columns.body.name).toBe("body");
    expect(columns.body.notNull).toBe(true);
  });
});

describe("forge.json config", () => {
  it("declares the @ism0080/forge-web site", () => {
    expect(forgeConfig.siteId).toBe("web");
    expect(forgeConfig.entry).toBe("dist");
    expect(forgeConfig.apiBaseUrl).toBe("http://localhost:8787");
    expect(forgeConfig.spa).toBe(true);
    expect(forgeConfig.database.migrations).toBe("drizzle");
  });

  it("contains no template placeholders", () => {
    expect(JSON.stringify(forgeConfig)).not.toContain("{{");
  });
});
