import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { profiles, rulesByProfile } from "../index.ts";

const packageDirectory = fileURLToPath(new URL("..", import.meta.url));
const executable = fileURLToPath(
  new URL("../../../../node_modules/oxlint/bin/oxlint", import.meta.url),
);
const config = "tests/fixtures/architecture/oxlint.json";
const fixtureRoot = "tests/fixtures/architecture/packages/core/src";

function runFixture(fixture: string): { status: number | null; output: string } {
  const result = spawnSync(
    process.execPath,
    [executable, "--config", config, `${fixtureRoot}/${fixture}`],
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

  it("rejects server package and relative packages/server imports", () => {
    const result = runFixture("server-imports.ts");

    expect(result.status).toBe(1);
    expect(countOccurrences(result.output, "forge(no-server-import)")).toBe(7);
  });

  it("rejects node:* imports, exports, dynamic imports, and requires", () => {
    const result = runFixture("node-imports.ts");

    expect(result.status).toBe(1);
    expect(countOccurrences(result.output, "forge(no-node-runtime-import)")).toBe(6);
  });

  it("allows shared code with effect and relative non-server imports", () => {
    const result = runFixture("clean.ts");

    expect(result.status).toBe(0);
    expect(result.output).not.toContain("forge(no-server-import)");
    expect(result.output).not.toContain("forge(no-node-runtime-import)");
  });
});
