import { spawn, spawnSync } from "node:child_process";

const isWindows = process.platform === "win32";

const spawnPnpm = (args) =>
  isWindows
    ? spawn(`pnpm ${args.join(" ")}`, { stdio: "inherit", shell: true })
    : spawn("pnpm", args, { stdio: "inherit", detached: true });

const children = [spawnPnpm(["dev:api"]), spawnPnpm(["--filter", "@app/web", "dev"])];
const settled = new Set();

let shuttingDown = false;
let exitCode = 0;

const setExitCode = (code) => {
  exitCode = code;
  process.exitCode = code;
};

const settle = (child) => {
  settled.add(child);
  if (settled.size === children.length) {
    process.exit(exitCode);
  }
};

const terminate = (child, signal) => {
  if (settled.has(child) || child.pid === undefined) {
    return;
  }
  if (isWindows) {
    if (child.exitCode === null && child.signalCode === null) {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error?.code !== "ESRCH") {
      throw error;
    }
  }
};

const stopChildren = (signal) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  for (const child of children) {
    terminate(child, signal);
  }
};

const handleSignal = (signal) => {
  setExitCode(signal === "SIGINT" ? 130 : 143);
  stopChildren(signal);
};

process.on("SIGINT", () => handleSignal("SIGINT"));
process.on("SIGTERM", () => handleSignal("SIGTERM"));

for (const child of children) {
  child.on("error", (error) => {
    console.error(`dev: failed to start child process: ${error.message}`);
    setExitCode(1);
    stopChildren("SIGTERM");
    settle(child);
  });
  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      if (signal !== null) {
        setExitCode(1);
      } else if (code !== null && code !== 0) {
        setExitCode(code);
      }
      stopChildren("SIGTERM");
    }
    settle(child);
  });
}
