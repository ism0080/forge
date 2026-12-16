import { dirname, resolve } from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const DEPLOYABLE_APP_PACKAGES = ["@ism0080/forge-server", "@ism0080/forge-cloud"] as const;

const DEPLOYABLE_APP_DIRECTORIES = [
  ["apps", "server"],
  ["apps", "cloud"],
  ["packages", "server"],
] as const;

function isRelativeSource(source: string): boolean {
  return source === "." || source === ".." || source.startsWith("./") || source.startsWith("../");
}

function isDeployableAppPackageSource(source: string): boolean {
  return DEPLOYABLE_APP_PACKAGES.some(
    (packageName) => source === packageName || source.startsWith(`${packageName}/`),
  );
}

function deployableAppOwner(filePath: string): string | null {
  const segments = filePath.replaceAll("\\", "/").split("/");

  for (let index = 0; index < segments.length - 1; index += 1) {
    const parent = segments[index];
    const child = segments[index + 1];

    if (
      DEPLOYABLE_APP_DIRECTORIES.some(
        ([appDirectory, appName]) => parent === appDirectory && child === appName,
      )
    ) {
      return `${parent}/${child}`;
    }
  }

  return null;
}

function resolvesIntoDeployableApp(filename: string, source: string): boolean {
  if (!isRelativeSource(source)) return false;

  const normalizedFilename = filename.replaceAll("\\", "/");
  const resolved = resolve(dirname(normalizedFilename), source).replaceAll("\\", "/");
  const targetApp = deployableAppOwner(resolved);
  if (targetApp === null) return false;

  return targetApp !== deployableAppOwner(normalizedFilename);
}

function isForbiddenDeployableAppSource(filename: string, source: string): boolean {
  return isDeployableAppPackageSource(source) || resolvesIntoDeployableApp(filename, source);
}

function stringLiteralValue(node: ESTree.Node): string | null {
  if (node.type !== "Literal" || typeof node.value !== "string") return null;
  return node.value;
}

/** Keep shared library packages independent of deployable app packages under apps/*. */
export const noServerImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow shared packages from importing deployable app packages (apps/*), including @ism0080/forge-server, @ism0080/forge-cloud, apps/server, and apps/cloud.",
    },
    messages: {
      serverImport:
        "Shared packages must not import deployable app packages (apps/*): @ism0080/forge-server, @ism0080/forge-cloud, apps/server, or apps/cloud. Keep shared contracts in @ism0080/forge-core.",
    },
  },
  create(context) {
    const reportIfForbidden = (node: ESTree.Node, source: string): void => {
      if (isForbiddenDeployableAppSource(context.filename, source)) {
        context.report({ node, messageId: "serverImport" });
      }
    };

    return {
      ImportDeclaration(node) {
        reportIfForbidden(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source !== null && node.source !== undefined) {
          reportIfForbidden(node, node.source.value);
        }
      },
      ExportAllDeclaration(node) {
        reportIfForbidden(node, node.source.value);
      },
      ImportExpression(node) {
        const source = stringLiteralValue(node.source);
        if (source !== null) {
          reportIfForbidden(node, source);
        }
      },
      CallExpression(node) {
        if (
          node.callee.type !== "Identifier" ||
          node.callee.name !== "require" ||
          node.arguments.length !== 1
        ) {
          return;
        }

        const argument = node.arguments[0];
        if (argument === undefined) return;

        const source = stringLiteralValue(argument);
        if (source !== null) {
          reportIfForbidden(node, source);
        }
      },
    };
  },
});
