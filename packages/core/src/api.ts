import { HttpApi, OpenApi } from "effect/http-api";
import { APP_CONFIG } from "./app-config.js";
import { HealthGroup } from "./groups/health.js";
import { NotesGroup } from "./groups/notes.js";

export const Api = HttpApi.make("app")
  .add(HealthGroup)
  .add(NotesGroup)
  .annotateMerge(OpenApi.annotations({ title: APP_CONFIG.name, version: "0.0.1" }));
