import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const NODE_RUNTIME_PREFIX = "node:";

function isNodeRuntimeSource(source: string): boolean {
  return source.startsWith(NODE_RUNTIME_PREFIX);
}

function stringLiteralValue(node: ESTree.Node): string | null {
  if (node.type !== "Literal" || typeof node.value !== "string") return null;
  return node.value;
}

/** Keep shared core and SDK code portable across Node and browser runtimes. */
export const noNodeRuntimeImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow node:* runtime imports in shared core and SDK code that must run in browser and server environments.",
    },
    messages: {
      nodeRuntimeImport:
        "Do not import node:* runtime modules in shared code. Move runtime-specific code to the server package or use a portable Effect API.",
    },
  },
  create(context) {
    const reportIfNodeRuntime = (node: ESTree.Node, source: string): void => {
      if (isNodeRuntimeSource(source)) {
        context.report({ node, messageId: "nodeRuntimeImport" });
      }
    };

    return {
      ImportDeclaration(node) {
        reportIfNodeRuntime(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source !== null && node.source !== undefined) {
          reportIfNodeRuntime(node, node.source.value);
        }
      },
      ExportAllDeclaration(node) {
        reportIfNodeRuntime(node, node.source.value);
      },
      ImportExpression(node) {
        const source = stringLiteralValue(node.source);
        if (source !== null) {
          reportIfNodeRuntime(node, source);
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
          reportIfNodeRuntime(node, source);
        }
      },
    };
  },
});
