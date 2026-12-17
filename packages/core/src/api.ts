import { HttpApi, OpenApi } from "effect/http-api";
import { HealthGroup } from "./groups/health.js";
import { NotesGroup } from "./groups/notes.js";

export const Api = HttpApi.make("app")
  .add(HealthGroup)
  .add(NotesGroup)
  .annotateMerge(OpenApi.annotations({ title: "App HttpApi", version: "0.0.1" }));
