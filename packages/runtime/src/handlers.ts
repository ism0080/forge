import { Layer } from "effect";
import { HealthHandler } from "./handlers/health.js";
import { NotesHandler } from "./handlers/notes.js";

export const handlers = Layer.mergeAll(HealthHandler, NotesHandler);
