// @ts-nocheck
import { Api } from "@ism0080/forge-server";
import { main } from "../../../apps/server/src/main";
import { load } from "@ism0080/forge-server/db";
import { legacyMain } from "../../server/src/main";

export const staticServerImports = { Api, main, load, legacyMain };

export { Api as ApiFromServer } from "@ism0080/forge-server";

export * from "../../../apps/server/src/main";

export const dynamicServerImport = () => import("@ism0080/forge-server");

export const relativeDynamicServerImport = () => import("../../../apps/server/src/main");
