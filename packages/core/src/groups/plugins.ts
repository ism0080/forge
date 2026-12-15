import { PluginsListResponseSchema } from "../index.js";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

export const PluginsGroup = HttpApiGroup.make("server.plugins").add(
  HttpApiEndpoint.get("plugins.list", "/api/plugins", {
    success: PluginsListResponseSchema,
  }),
);
