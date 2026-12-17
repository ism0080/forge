import type { PluginDescriptor } from "@app/core";

export const plugins: ReadonlyArray<PluginDescriptor> = [
  {
    id: "files",
    capabilities: [
      {
        id: "upload",
        description: "Uploads static assets to object storage",
      },
      {
        id: "serve",
        description: "Serves site assets from object storage",
      },
    ],
  },
];
