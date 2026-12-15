import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const canaryDirectory = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(canaryDirectory, "..", "..");
const fixturesDirectory = join(canaryDirectory, "fixtures");
const tsconfigFixturePath = join(canaryDirectory, "tsconfig.fixture.json");
const tsconfigBasePath = join(repoRoot, "tsconfig.base.json");
const tscPath = join(repoRoot, "node_modules", "typescript", "lib", "_tsc.js");
const EFFECT_LANGUAGE_SERVICE = "@effect/language-service";

const fail = (message) => {
  throw new Error(message);
};

const cases = [
  {
    name: "floating-effect",
    fixture: "fixtures/floating-effect.ts",
    expectedDiagnostic: "floatingEffect",
    shouldFail: true,
    diagnosticSeverity: undefined,
  },
  {
    name: "nested-run",
    fixture: "fixtures/nested-run.ts",
    expectedDiagnostic: "runEffectInsideEffect",
    shouldFail: true,
    diagnosticSeverity: { runEffectInsideEffect: "error" },
  },
  {
    name: "clean",
    fixture: "fixtures/clean.ts",
    expectedDiagnostic: undefined,
    shouldFail: false,
    diagnosticSeverity: undefined,
  },
];

let tempDirectory;
let exitCode = 0;

try {
  let tscSource;
  try {
    tscSource = readFileSync(tscPath, "utf8");
  } catch (error) {
    fail(`could not read TypeScript compiler at ${tscPath}: ${error.message}`);
  }

  if (!tscSource.includes("floatingEffect") || !tscSource.includes("runEffectInsideEffect")) {
    fail(
      `TypeScript at ${tscPath} is not patched with Effect diagnostics. Run \`pnpm prepare\` to apply \`effect-language-service patch\`.`,
    );
  }

  const baseTsConfig = JSON.parse(readFileSync(tsconfigBasePath, "utf8"));
  const basePlugins = baseTsConfig?.compilerOptions?.plugins;

  if (
    !Array.isArray(basePlugins) ||
    !basePlugins.some((plugin) => plugin?.name === EFFECT_LANGUAGE_SERVICE)
  ) {
    fail(
      `tsconfig.base.json must configure "${EFFECT_LANGUAGE_SERVICE}" in compilerOptions.plugins.`,
    );
  }

  const requireFromCore = createRequire(join(repoRoot, "packages", "core", "package.json"));
  const effectDirectory = dirname(requireFromCore.resolve("effect/package.json"));
  const fixtureConfig = JSON.parse(readFileSync(tsconfigFixturePath, "utf8"));

  tempDirectory = mkdtempSync(join(tmpdir(), "forge-effect-canary-"));
  cpSync(fixturesDirectory, join(tempDirectory, "fixtures"), { recursive: true });
  mkdirSync(join(tempDirectory, "node_modules"), { recursive: true });
  symlinkSync(
    effectDirectory,
    join(tempDirectory, "node_modules", "effect"),
    process.platform === "win32" ? "junction" : "dir",
  );

  for (const testCase of cases) {
    const config = structuredClone(fixtureConfig);
    delete config.include;
    config.files = [testCase.fixture];
    config.compilerOptions = {
      ...config.compilerOptions,
      plugins: structuredClone(basePlugins),
    };

    if (testCase.diagnosticSeverity !== undefined) {
      const effectPlugin = config.compilerOptions.plugins.find(
        (plugin) => plugin?.name === EFFECT_LANGUAGE_SERVICE,
      );

      if (effectPlugin === undefined) {
        fail(`could not find the ${EFFECT_LANGUAGE_SERVICE} plugin entry in the test config.`);
      }

      const existingDiagnosticSeverity = effectPlugin.diagnosticSeverity;

      if (existingDiagnosticSeverity === undefined) {
        effectPlugin.diagnosticSeverity = { ...testCase.diagnosticSeverity };
      } else {
        effectPlugin.diagnosticSeverity = {
          ...existingDiagnosticSeverity,
          ...testCase.diagnosticSeverity,
        };
      }
    }

    const configPath = join(tempDirectory, `tsconfig.${testCase.name}.json`);
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

    const result = spawnSync(process.execPath, [tscPath, "-p", configPath, "--pretty", "false"], {
      cwd: tempDirectory,
      encoding: "utf8",
    });

    if (result.error !== undefined) {
      fail(`${testCase.name}: could not run tsc: ${result.error.message}`);
    }

    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;

    if (testCase.shouldFail) {
      if (result.status === 0) {
        fail(`${testCase.name}: expected tsc to fail, but it exited successfully.\n${output}`);
      }
      if (!output.includes(testCase.expectedDiagnostic)) {
        fail(
          `${testCase.name}: expected diagnostic "${testCase.expectedDiagnostic}" was not reported.\n${output}`,
        );
      }
    } else if (result.status !== 0) {
      fail(`${testCase.name}: expected tsc to exit 0, but it exited ${result.status}.\n${output}`);
    }
  }
} catch (error) {
  console.error(`effect-canary: ${error instanceof Error ? error.message : String(error)}`);
  exitCode = 1;
} finally {
  if (tempDirectory !== undefined) {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}

if (exitCode !== 0) {
  process.exitCode = exitCode;
} else {
  console.log(
    "effect-canary: tsconfig.base.json plugin inherited; floatingEffect and runEffectInsideEffect reported; clean fixture passed.",
  );
}
