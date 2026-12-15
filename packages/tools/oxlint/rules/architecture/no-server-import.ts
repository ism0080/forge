import { dirname, resolve } from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const SERVER_PACKAGE = "@ism0080/forge-server";

function isRelativeSource(source: string): boolean {
  return source === "." || source === ".." || source.startsWith("./") || source.startsWith("../");
}

function resolvesIntoServerPackage(filename: string, source: string): boolean {
  if (!isRelativeSource(source)) return false;

  const normalizedFilename = filename.replaceAll("\\", "/");
  const resolved = resolve(dirname(normalizedFilename), source).replaceAll("\\", "/");
  const segments = resolved.split("/");

  for (let index = 0; index < segments.length - 1; index += 1) {
    if (segments[index] === "packages" && segments[index + 1] === "server") {
      return true;
    }
  }

  return false;
}

function isForbiddenServerSource(filename: string, source: string): boolean {
  return (
    source === SERVER_PACKAGE ||
    source.startsWith(`${SERVER_PACKAGE}/`) ||
    resolvesIntoServerPackage(filename, source)
  );
}

function stringLiteralValue(node: ESTree.Node): string | null {
  if (node.type !== "Literal" || typeof node.value !== "string") return null;
  return node.value;
}

/** Keep shared core and SDK code independent of the server package. */
export const noServerImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow importing @ism0080/forge-server or files under packages/server from shared core and SDK code.",
    },
    messages: {
      serverImport:
        "Do not import the server package or packages/server from shared code. Keep shared contracts in @ism0080/forge-core.",
    },
  },
  create(context) {
    const reportIfForbidden = (node: ESTree.Node, source: string): void => {
      if (isForbiddenServerSource(context.filename, source)) {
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
