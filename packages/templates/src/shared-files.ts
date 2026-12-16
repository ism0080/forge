import { readFileSync } from "node:fs";
import type { TemplateFile } from "./types.js";

const read = (name: string) => readFileSync(new URL(`./shared/${name}`, import.meta.url), "utf8");

const readForgeVersion = (): string => {
  const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  const parsed: { version?: unknown } | null = JSON.parse(raw);
  if (parsed === null) {
    throw new Error("Unable to read version from packages/templates/package.json");
  }
  const version = String(parsed.version);
  if (version.length === 0 || version !== parsed.version) {
    throw new Error("Unable to read version from packages/templates/package.json");
  }
  return version;
};

export const forgeVersion = readForgeVersion();

export const sharedFiles: ReadonlyArray<TemplateFile> = [
  {
    path: ".gitignore",
    content: read(".gitignore"),
  },
  {
    path: ".npmrc",
    content: read(".npmrc"),
  },
  {
    path: "AGENTS.md",
    content: read("AGENTS.md"),
  },
  {
    path: "lefthook.yml",
    content: read("lefthook.yml"),
  },
  {
    path: "oxlint.config.ts",
    content: read("oxlint.config.ts"),
  },
];
