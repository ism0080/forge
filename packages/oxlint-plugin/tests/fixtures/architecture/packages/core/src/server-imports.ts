// @ts-nocheck
import { Api } from "@app/server";
import { main } from "../../../apps/server/src/main";
import { load } from "@app/server/db";
import { legacyMain } from "../../server/src/main";

export const staticServerImports = { Api, main, load, legacyMain };

export { Api as ApiFromServer } from "@app/server";

export * from "../../../apps/server/src/main";

export const dynamicServerImport = () => import("@app/server");

export const relativeDynamicServerImport = () => import("../../../apps/server/src/main");
