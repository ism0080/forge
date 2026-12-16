import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { getTemplate, sharedFiles, templates } from "../src/index.js";

const srcDir = fileURLToPath(new URL("../src", import.meta.url));
const sharedPaths = new Set(sharedFiles.map((file) => file.path));
const readForgeVersion = (): string => {
  const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  const match = raw.match(/"version":\s*"([^"]+)"/);
  if (!match?.[1]) {
    throw new Error("Unable to read version from packages/templates/package.json");
  }
  return match[1];
};
const forgeVersion = readForgeVersion();

describe("templates", () => {
  it("ships only the minimal default floor", () => {
    expect(templates.map((template) => template.id)).toEqual(["default"]);
    expect(getTemplate("default")).toBeDefined();
    expect(getTemplate("pwa")).toBeUndefined();
  });

  it.each(templates.map((template) => [template.id, template] as const))(
    "%s: has a name and description",
    (_id, template) => {
      expect(template.name.length).toBeGreaterThan(0);
      expect(template.description.length).toBeGreaterThan(0);
    },
  );

  it.each(templates.map((template) => [template.id, template] as const))(
    "%s: every listed file exists in the template sources",
    (_id, template) => {
      const occurrences = new Map<string, number>();

      for (const file of template.files) {
        const occurrence = occurrences.get(file.path) ?? 0;
        occurrences.set(file.path, occurrence + 1);

        const sourceDir = sharedPaths.has(file.path)
          ? occurrence === 0
            ? `${srcDir}/shared`
            : `${srcDir}/template-files/${template.id}`
          : `${srcDir}/template-files/${template.id}`;

        expect(
          existsSync(`${sourceDir}/${file.path}`),
          `missing source for ${template.id}: ${file.path} (expected ${sourceDir}/${file.path})`,
        ).toBe(true);
      }
    },
  );

  it.each(templates.map((template) => [template.id, template] as const))(
    "%s: package.json is valid JSON with a name",
    (_id, template) => {
      const pkg = template.files.find((file) => file.path === "package.json");
      expect(pkg, "template must declare a package.json").toBeDefined();

      const parsed: { name?: unknown } = JSON.parse(pkg!.content);
      expect(parsed.name).toBeTypeOf("string");
    },
  );

  it("resolves @ism0080 dependencies to the current lockstep version", () => {
    for (const template of templates) {
      const pkg = template.files.find((file) => file.path === "package.json");
      expect(pkg, "template must declare a package.json").toBeDefined();

      const parsed: {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      } = JSON.parse(pkg!.content);
      const dependencies = { ...parsed.dependencies, ...parsed.devDependencies };
      const forgeDependencies = Object.entries(dependencies).filter(([name]) =>
        name.startsWith("@ism0080/"),
      );

      expect(forgeDependencies.map(([name]) => name).sort()).toEqual([
        "@ism0080/forge-sdk",
        "@ism0080/forge-vite-plugin",
        "@ism0080/oxlint-plugin-forge",
      ]);

      for (const [name, range] of forgeDependencies) {
        expect(range, `${template.id}: ${name} must match the workspace version`).toBe(
          `^${forgeVersion}`,
        );
        expect(range, `${template.id}: ${name} must not use the stale version`).not.toContain(
          "0.3.2",
        );
      }
    }
  });

  it("never leaves unresolved forgeVersion placeholders in generated files", () => {
    for (const template of templates) {
      for (const file of template.files) {
        expect(
          file.content,
          `${template.id}: ${file.path} still contains {{forgeVersion}}`,
        ).not.toContain("{{forgeVersion}}");
        expect(file.content, `${template.id}: ${file.path} references stale 0.3.2`).not.toContain(
          "0.3.2",
        );
      }
    }
  });

  it("includes the minimal floor files and hooks", () => {
    const template = getTemplate("default");
    expect(template).toBeDefined();
    const paths = new Set(template!.files.map((file) => file.path));

    for (const required of [
      ".gitignore",
      "lefthook.yml",
      "oxlint.config.ts",
      "tsconfig.json",
      "vite.config.ts",
      "package.json",
      "index.html",
      "src/main.ts",
    ]) {
      expect(paths.has(required), `missing ${required}`).toBe(true);
    }

    const lefthook = template!.files.find((file) => file.path === "lefthook.yml");
    expect(lefthook?.content).toContain("lint:");
    expect(lefthook?.content).toContain("typecheck:");
    expect(lefthook?.content).toContain("format-check:");
  });

  it("writes the site id placeholder without surrounding whitespace", () => {
    for (const template of templates) {
      for (const file of template.files) {
        expect(
          file.content,
          `${template.id}: ${file.path} contains {{ siteId }} with whitespace, which the CLI cannot replace`,
        ).not.toMatch(/\{\{\s+siteId\s+\}\}/);
      }
    }
  });

  it("deploys the default template from its build output", () => {
    const base = templates.find((template) => template.id === "default");
    expect(base?.config?.entry).toBe("dist");
  });

  it("only shared files may be overridden, and only once", () => {
    for (const template of templates) {
      const counts = new Map<string, number>();

      for (const file of template.files) {
        counts.set(file.path, (counts.get(file.path) ?? 0) + 1);
      }

      for (const [path, count] of counts) {
        if (count === 1) {
          continue;
        }

        expect(
          sharedPaths.has(path),
          `${template.id}: ${path} is listed ${count} times but is not a shared file`,
        ).toBe(true);
        expect(count, `${template.id}: ${path} is listed ${count} times`).toBe(2);
      }
    }
  });
});
