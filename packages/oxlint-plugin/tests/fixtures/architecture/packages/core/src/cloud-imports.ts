// @ts-nocheck
import { worker } from "@ism0080/forge-cloud";
import { stack } from "../../../apps/cloud/src/index";
import { handler } from "@ism0080/forge-cloud/worker";

export const staticCloudImports = { worker, stack, handler };

export { worker as workerFromCloud } from "@ism0080/forge-cloud";

export * from "../../../apps/cloud/src/index";

export const dynamicCloudImport = () => import("@ism0080/forge-cloud");

export const relativeDynamicCloudImport = () => import("../../../apps/cloud/src/index");
