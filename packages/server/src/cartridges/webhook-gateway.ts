import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { WebhookConfigLayer } from "../config/webhook.js";
import { JobForwarderWebhookLayer } from "../services/jobs/forwarder.js";
import { cartridgeFromLayer, withCartridgeLifecycle } from "./cartridge.js";

export const WebhookForwardingLayer = JobForwarderWebhookLayer.pipe(
  Layer.provide(Layer.merge(WebhookConfigLayer, FetchHttpClient.layer)),
);

export const WebhookGatewayLayer = Layer.mergeAll(
  WebhookConfigLayer,
  FetchHttpClient.layer,
  WebhookForwardingLayer,
);

export const webhookGatewayCartridge = withCartridgeLifecycle(
  cartridgeFromLayer("webhook-gateway", WebhookGatewayLayer),
);
