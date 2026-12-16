export type { Template, TemplateConfig, TemplateFile } from "./types.js";

import { sharedFiles } from "./shared-files.js";
import { defaultTemplate } from "./templates/default.js";
import type { Template } from "./types.js";

export { defaultTemplate, sharedFiles };

export const templates: ReadonlyArray<Template> = [defaultTemplate];

export const getTemplate = (id: string): Template | undefined =>
  templates.find((template) => template.id === id);
