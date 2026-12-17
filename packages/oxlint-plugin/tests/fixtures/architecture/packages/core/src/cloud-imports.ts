// @ts-nocheck
import { worker } from "@app/cloud";
import { stack } from "../../../apps/cloud/src/index";
import { handler } from "@app/cloud/worker";

export const staticCloudImports = { worker, stack, handler };

export { worker as workerFromCloud } from "@app/cloud";

export * from "../../../apps/cloud/src/index";

export const dynamicCloudImport = () => import("@app/cloud");

export const relativeDynamicCloudImport = () => import("../../../apps/cloud/src/index");
