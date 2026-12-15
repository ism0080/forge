// @ts-nocheck
import { Api } from "@ism0080/forge-server";
import { main } from "../../server/src/main";
import { load } from "@ism0080/forge-server/db";

export const staticServerImports = { Api, main, load };

export { Api as ApiFromServer } from "@ism0080/forge-server";

export * from "../../server/src/main";

export const dynamicServerImport = () => import("@ism0080/forge-server");

export const relativeDynamicServerImport = () => import("../../server/src/main");
