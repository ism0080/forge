export interface AppConfig {
  readonly name: string;
  readonly slug: string;
  readonly description: string;
  readonly themeColor: string;
  readonly cloud: {
    readonly stack: string;
    readonly workerName: string;
    readonly databaseName: string;
    readonly bucketName: string;
    readonly kvNamespaceName: string;
    readonly queueName: string;
  };
}

export const APP_CONFIG = {
  name: "App Template",
  slug: "app-template",
  description: "Local-first PWA, API, CLI, and MCP template",
  themeColor: "#0f172a",
  cloud: {
    stack: "AppTemplate",
    workerName: "app-template",
    databaseName: "app-template-db",
    bucketName: "app-template-bucket",
    kvNamespaceName: "app-template-cache",
    queueName: "app-template-queue",
  },
} as const satisfies AppConfig;
