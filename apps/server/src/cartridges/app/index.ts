import * as NodeServices from "@effect/platform-node/NodeServices";
import { cartridgeFromLayer } from "@app/runtime";

export const NodeServicesCartridge = cartridgeFromLayer("node-services", NodeServices.layer);
