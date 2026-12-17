import * as NodeServices from "@effect/platform-node/NodeServices";
import { AppConfigLayer, cartridgeFromLayer } from "@app/runtime";

export const AppConfigCartridge = cartridgeFromLayer("app-config", AppConfigLayer);
export const NodeServicesCartridge = cartridgeFromLayer("node-services", NodeServices.layer);
