import { Layer } from "effect";
import { DbClockLayer } from "../services/db/shared.js";
import { JobRunnerLayer } from "../services/jobs/runner.js";
import { cartridgeFromLayer, withCartridgeLifecycle } from "./cartridge.js";

const JobRunnerWithClockLayer = JobRunnerLayer.pipe(Layer.provide(DbClockLayer));

export const jobRunnerCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("job-runner", JobRunnerWithClockLayer),
);
