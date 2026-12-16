import { cartridgeFromLayer, withCartridgeLifecycle } from "@ism0080/forge-runtime";
import { JobsServiceLayer } from "./service.js";

export { jobRunnerCartridge } from "@ism0080/forge-runtime";
export { JobsServiceLayer } from "./service.js";

export const scheduledJobsCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("scheduled-jobs", JobsServiceLayer),
);
