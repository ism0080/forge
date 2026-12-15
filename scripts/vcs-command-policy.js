import { execFileSync } from "node:child_process";

const disabledValues = new Set(["0", "false", "no", "off"]);

const fail = (messages) => {
  console.error("vcs-command-policy: commit gate policy violation");
  for (const message of messages) {
    console.error(`  - ${message}`);
  }
  process.exit(1);
};

const runGit = (args) => {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (error) {
    if (error && error.status === 1) {
      return undefined;
    }
    throw error;
  }
};

const normalizeEnvironmentValue = (value) => value.trim().toLowerCase();

const isDisabledValue = (value) => disabledValues.has(normalizeEnvironmentValue(value));

const collectEnvironmentViolations = () => {
  const violations = [];
  const lefthook = process.env.LEFTHOOK;

  if (lefthook !== undefined && isDisabledValue(lefthook)) {
    violations.push("LEFTHOOK=0 bypasses the commit gate; unset LEFTHOOK and run the hooks.");
  }

  const lefthookDisable = process.env.LEFTHOOK_DISABLE;

  if (
    lefthookDisable !== undefined &&
    normalizeEnvironmentValue(lefthookDisable) !== "" &&
    !isDisabledValue(lefthookDisable)
  ) {
    violations.push(
      "LEFTHOOK_DISABLE bypasses the commit gate; unset LEFTHOOK_DISABLE and run the hooks.",
    );
  }

  return violations;
};

const normalizeHooksPath = (value) =>
  value
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "");

const collectHooksPathViolations = () => {
  const hooksPath = runGit(["config", "--get", "core.hooksPath"]);

  if (hooksPath === undefined) {
    return [];
  }

  const trimmed = hooksPath.trim();

  if (trimmed === "" || normalizeHooksPath(trimmed) === ".git/hooks") {
    return [];
  }

  return [
    `core.hooksPath is set to "${trimmed}" instead of the default .git/hooks; run \`git config --unset core.hooksPath\` to restore the commit gate.`,
  ];
};

const wrapsHookBypass = (value) => {
  if (value.includes("--no-verify")) {
    return true;
  }
  return /(?:^|[\s;&|"'`])-n(?=$|[\s;&|"'`])/u.test(value);
};

const collectAliasViolations = () => {
  const output = runGit(["config", "--get-regexp", "--null", "^alias\\."]);

  if (output === undefined) {
    return [];
  }

  const seen = new Set();
  const violations = [];

  for (const entry of output.split("\0")) {
    const separator = entry.indexOf("\n");

    if (separator === -1) {
      continue;
    }

    const key = entry.slice(0, separator).trim();
    const value = entry.slice(separator + 1).trim();

    if (!key.startsWith("alias.") || !wrapsHookBypass(value)) {
      continue;
    }

    const aliasName = key.slice("alias.".length);
    const identity = `${aliasName}\0${value}`;

    if (seen.has(identity)) {
      continue;
    }

    seen.add(identity);
    violations.push(
      `git alias "${aliasName}" wraps hook bypass (${value}); remove it with \`git config --unset alias.${aliasName}\`.`,
    );
  }

  return violations;
};

let violations;
try {
  violations = [
    ...collectEnvironmentViolations(),
    ...collectHooksPathViolations(),
    ...collectAliasViolations(),
  ];
} catch (error) {
  fail([`could not inspect git configuration: ${error instanceof Error ? error.message : error}`]);
}

if (violations.length > 0) {
  fail(violations);
}
