export { type MailApi, MailError, type MailMessage, MailService } from "./service.js";
export { MailConsoleLayer } from "./console.js";
export {
  HttpResendClientLayer,
  type ResendClientApi,
  ResendClientService,
  ResendDeliveryError,
  ResendMailLayer,
} from "./resend.js";
