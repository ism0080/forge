import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { profiles, rulesByProfile } from "../index.ts";

const packageDirectory = fileURLToPath(new URL("..", import.meta.url));
const executable = fileURLToPath(
  new URL("../../../node_modules/oxlint/bin/oxlint", import.meta.url),
);
const config = "tests/fixtures/architecture/oxlint.json";
const fixtureBase = "tests/fixtures/architecture";

function runFixture(fixture: string): { status: number | null; output: string } {
  const result = spawnSync(
    process.execPath,
    [executable, "--config", config, `${fixtureBase}/${fixture}`],
    {
      cwd: packageDirectory,
      encoding: "utf8",
    },
  );
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function countOccurrences(output: string, needle: string): number {
  return output.split(needle).length - 1;
}

describe("architecture lint profile", () => {
  it("registers the boundary rules in the architecture profile", () => {
    expect(Object.keys(profiles.architecture).sort()).toEqual([
      "forge/no-node-runtime-import",
      "forge/no-server-import",
    ]);
    expect(profiles.architecture["forge/no-node-runtime-import"]).toBe("error");
    expect(profiles.architecture["forge/no-server-import"]).toBe("error");
    expect([...rulesByProfile.architecture].sort()).toEqual([
      "no-node-runtime-import",
      "no-server-import",
    ]);
  });

  it("rejects @ism0080/forge-server, apps/server, and legacy packages/server imports", () => {
    const result = runFixture("packages/core/src/server-imports.ts");

    expect(result.status).toBe(1);
    expect(countOccurrences(result.output, "forge(no-server-import)")).toBe(8);
  });

  it("rejects @ism0080/forge-cloud and apps/cloud imports", () => {
    const result = runFixture("packages/core/src/cloud-imports.ts");

    expect(result.status).toBe(1);
    expect(countOccurrences(result.output, "forge(no-server-import)")).toBe(7);
  });

  it("rejects node:* imports, exports, dynamic imports, and requires", () => {
    const result = runFixture("packages/core/src/node-imports.ts");

    expect(result.status).toBe(1);
    expect(countOccurrences(result.output, "forge(no-node-runtime-import)")).toBe(6);
  });

  it("allows shared code with effect and relative non-server imports", () => {
    const result = runFixture("packages/core/src/clean.ts");

    expect(result.status).toBe(0);
    expect(result.output).not.toContain("forge(no-server-import)");
    expect(result.output).not.toContain("forge(no-node-runtime-import)");
  });

  it("allows a deployable app to import its own relative files", () => {
    const result = runFixture("apps/cloud/src/clean-relative.ts");

    expect(result.status).toBe(0);
    expect(countOccurrences(result.output, "forge(no-server-import)")).toBe(0);
  });

  it("rejects cross-app imports from a deployable app", () => {
    const result = runFixture("apps/cloud/src/cross-app.ts");

    expect(result.status).toBe(1);
    expect(countOccurrences(result.output, "forge(no-server-import)")).toBe(2);
  });
});
