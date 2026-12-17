import { cartridgeFromLayer, withCartridgeLifecycle } from "@app/runtime";
import { JobsServiceLayer } from "./service.js";

export { jobRunnerCartridge } from "@app/runtime";
export { JobsServiceLayer } from "./service.js";

export const scheduledJobsCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("scheduled-jobs", JobsServiceLayer),
);
