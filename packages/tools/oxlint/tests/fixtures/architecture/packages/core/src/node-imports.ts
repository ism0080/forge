// @ts-nocheck
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const nodeImports = { readFileSync, join };

export { readFileSync as readFile } from "node:fs";

export * from "node:path";

export const dynamicNodeImport = () => import("node:os");

declare function require(id: string): unknown;

export const requiredNodeModule = require("node:fs");
