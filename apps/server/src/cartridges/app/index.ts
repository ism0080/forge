import * as NodeServices from "@effect/platform-node/NodeServices";
import { AppConfigLayer, cartridgeFromLayer } from "@ism0080/forge-runtime";

export const AppConfigCartridge = cartridgeFromLayer("app-config", AppConfigLayer);
export const NodeServicesCartridge = cartridgeFromLayer("node-services", NodeServices.layer);
