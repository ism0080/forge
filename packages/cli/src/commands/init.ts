import {
  CliError,
  DEFAULT_CONFIG,
  ForgeConfigSchema,
  SiteId,
  type ForgeConfig,
} from "@ism0080/forge-core";
import { getTemplate, templates, type Template } from "@ism0080/forge-templates";
import type { Mutable } from "effect/Types";
import * as Config from "effect/Config";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { cliError } from "../config.js";

const cwd = process.cwd();
const configPath = `${cwd}/forge.json`;

const apiBaseUrlConfig = Config.String("FORGE_API_BASE_URL").pipe(
  Config.withDefault(DEFAULT_CONFIG.apiBaseUrl),
);

const scaffoldTemplate = (siteId: string, template: Template) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    for (const file of template.files) {
      const filePath = path.join(cwd, file.path);
      const directory = path.dirname(filePath);
      const exists = yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false));
      if (!exists) {
        yield* fs
          .makeDirectory(directory, { recursive: true })
          .pipe(Effect.mapError(cliError(`Unable to create directory ${directory}`)));
      }
      const content = file.content.replace(/\{\{siteId\}\}/g, siteId);
      yield* fs
        .writeFileString(filePath, content)
        .pipe(Effect.mapError(cliError(`Unable to write ${file.path}`)));
    }
  });

export const initCommand = Command.make(
  "init",
  {
    siteId: Argument.String("site-id").pipe(Argument.optional),
    template: Flag.String("template").pipe(
      Flag.withDefault("default"),
      Flag.withDescription(
        "Template id to scaffold (only 'default', the minimal Forge floor, is available)",
      ),
    ),
  },
  Effect.fn(function* ({ siteId, template }) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const resolvedSiteId = Option.getOrElse(siteId, () => path.basename(cwd));
    const apiBaseUrl = yield* apiBaseUrlConfig;
    const templateDefinition = getTemplate(template);

    if (!templateDefinition) {
      const available = templates.map((candidate) => candidate.id).join(", ");
      return yield* new CliError({
        message: `Unknown template '${template}'. Available: ${available}`,
      });
    }

    const templateConfig = templateDefinition.config ?? {};
    const config: Mutable<ForgeConfig> = {
      siteId: SiteId.make(resolvedSiteId),
      entry: templateConfig.entry ?? ".",
      apiBaseUrl,
      spa: templateConfig.spa ?? true,
    };
    if (templateConfig.database !== undefined) {
      config.database = templateConfig.database;
    }

    const configJson = yield* Schema.encodeEffect(
      Schema.fromJsonString(ForgeConfigSchema, { space: 2 }),
    )(config).pipe(Effect.mapError(cliError("Unable to write forge.json")));

    yield* fs
      .writeFileString(configPath, `${configJson}\n`)
      .pipe(Effect.mapError(cliError("Unable to write forge.json")));

    const hasIndex = yield* fs
      .exists(path.join(cwd, "index.html"))
      .pipe(Effect.orElseSucceed(() => false));

    if (!hasIndex) {
      yield* scaffoldTemplate(resolvedSiteId, templateDefinition);
    }

    yield* Effect.log(
      `Initialized forge site '${resolvedSiteId}' with ${configPath} using template '${templateDefinition.id}'`,
    );
  }),
).pipe(
  Command.withDescription(
    "Initialize a forge site in this folder with the minimal Vite + TypeScript floor " +
      "(the living React PWA reference lives at apps/web in the Forge repo)",
  ),
);
