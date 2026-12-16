import { describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import { readCliVersion } from "../src/config.js";
import { createFloorFiles } from "../src/floor.js";

const FloorPackageSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    dependencies: Schema.Record(Schema.String, Schema.String),
    devDependencies: Schema.Record(Schema.String, Schema.String),
  }),
);

describe("createFloorFiles", () => {
  it("includes every file in the minimal Forge floor", () => {
    const files = createFloorFiles("demo", readCliVersion());
    const paths = files.map((file) => file.path);

    expect(paths).toContain(".gitignore");
    expect(paths).toContain(".npmrc");
    expect(paths).toContain("AGENTS.md");
    expect(paths).toContain("lefthook.yml");
    expect(paths).toContain("oxlint.config.ts");
    expect(paths).toContain("package.json");
    expect(paths).toContain("tsconfig.json");
    expect(paths).toContain("vite.config.ts");
    expect(paths).toContain("index.html");
    expect(paths).toContain("src/main.ts");
  });

  it("pins @ism0080/* packages to the current CLI lockstep version", () => {
    const version = readCliVersion();
    const files = createFloorFiles("demo", version);
    const pkgFile = files.find((file) => file.path === "package.json");

    expect(pkgFile).toBeDefined();
    if (pkgFile === undefined) {
      return;
    }

    const pkg = Schema.decodeUnknownSync(FloorPackageSchema)(pkgFile.content);
    expect(pkg.name).toBe("demo");
    expect(pkg.dependencies["@ism0080/forge-sdk"]).toBe(`^${version}`);
    expect(pkg.devDependencies["@ism0080/forge-vite-plugin"]).toBe(`^${version}`);
    expect(pkg.devDependencies["@ism0080/oxlint-plugin-forge"]).toBe(`^${version}`);
  });

  it("leaves no unresolved template placeholders in any floor file", () => {
    const files = createFloorFiles("demo", readCliVersion());

    for (const file of files) {
      expect(file.content).not.toContain("{{");
    }
  });
});
