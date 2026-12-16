import { DEFAULT_CONFIG, ForgeConfigSchema, SiteId, type ForgeConfig } from "@ism0080/forge-core";
import * as Config from "effect/Config";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { cliError, readCliVersion } from "../config.js";
import { createFloorFiles } from "../floor.js";

const cwd = process.cwd();
const configPath = `${cwd}/forge.json`;

const apiBaseUrlConfig = Config.String("FORGE_API_BASE_URL").pipe(
  Config.withDefault(DEFAULT_CONFIG.apiBaseUrl),
);

const encodePrettyForgeConfig = Schema.encodeEffect(
  Schema.fromJsonString(ForgeConfigSchema, { space: 2 }),
);

const scaffoldFloor = (siteId: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const files = createFloorFiles(siteId, readCliVersion());

    for (const file of files) {
      const filePath = path.join(cwd, file.path);
      const directory = path.dirname(filePath);
      const exists = yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false));
      if (!exists) {
        yield* fs
          .makeDirectory(directory, { recursive: true })
          .pipe(Effect.mapError(cliError(`Unable to create directory ${directory}`)));
      }
      yield* fs
        .writeFileString(filePath, file.content)
        .pipe(Effect.mapError(cliError(`Unable to write ${file.path}`)));
    }
  });

export const initCommand = Command.make(
  "init",
  {
    siteId: Argument.String("site-id").pipe(Argument.optional),
  },
  Effect.fn(function* ({ siteId }) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const resolvedSiteId = Option.getOrElse(siteId, () => path.basename(cwd));
    const apiBaseUrl = yield* apiBaseUrlConfig;

    const config: ForgeConfig = {
      siteId: SiteId.make(resolvedSiteId),
      entry: "dist",
      apiBaseUrl,
      spa: true,
    };

    const serializedConfig = yield* encodePrettyForgeConfig(config).pipe(
      Effect.mapError(cliError("Unable to encode forge.json")),
    );

    yield* fs
      .writeFileString(configPath, `${serializedConfig}\n`)
      .pipe(Effect.mapError(cliError("Unable to write forge.json")));

    const hasIndex = yield* fs
      .exists(path.join(cwd, "index.html"))
      .pipe(Effect.orElseSucceed(() => false));

    if (!hasIndex) {
      yield* scaffoldFloor(resolvedSiteId);
    }

    yield* Effect.log(`Initialized forge site '${resolvedSiteId}' with ${configPath}`);
  }),
).pipe(
  Command.withDescription(
    "Initialize a forge site in this folder with the minimal Vite + TypeScript floor " +
      "(the living React PWA reference lives at apps/web in the Forge repo)",
  ),
);
