// Configuration and auth
export { serverConfig } from "./config/server.js";
export type { ServerConfig } from "./config/server.js";
export {
  AuthConfigService,
  AuthMiddleware,
  authTokenOption,
  makeAuthConfigLayer,
  resolveAuthUser,
} from "./middleware/auth.js";
export type { AuthConfig, AuthConfigOptions } from "./middleware/auth.js";

// Auth / identity port
export { AuthService, AuthServiceLive } from "./services/auth/service.js";
export type { AuthApi, AuthUser } from "./services/auth/service.js";
export {
  DEFAULT_SESSION_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  createSessionToken,
  formatSessionCookie,
  parseCookieHeader,
  verifySessionToken,
} from "./services/auth/session.js";
export {
  CF_ACCESS_JWT_HEADER,
  verifyCloudflareAccessJwt,
} from "./services/auth/cloudflare-access.js";
export type { CfAccessConfig, JwksFetcher } from "./services/auth/cloudflare-access.js";

// Request logging and request IDs
export { REQUEST_ID_HEADER, RequestIdMiddleware } from "./middleware/request-id.js";
export {
  LoggingLayer,
  LogLevelConfigLayer,
  makeLoggingConfigLayer,
  parseLogFormat,
  parseLogLevel,
} from "./logging/index.js";
export type { LogFormat, LoggingConfig, LoggingConfigOverrides } from "./logging/index.js";

// Cartridge primitives
export {
  cartridgeFromLayer,
  composeCartridges,
  DEFAULT_CARTRIDGE_SHUTDOWN_TIMEOUT,
  optionalCartridge,
  parseDisabledCartridges,
  withCartridgeLifecycle,
} from "./cartridges/cartridge.js";
export type { Cartridge } from "./cartridges/cartridge.js";

// Cache port
export { CacheService } from "./services/cache/service.js";
export type { CacheApi } from "./services/cache/service.js";
export { InMemoryCacheLayer, makeInMemoryCache } from "./services/cache/in-memory.js";
export type { CacheEntry, CacheStore } from "./services/cache/in-memory.js";

// Mail port
export { type MailApi, MailError, type MailMessage, MailService } from "./services/mail/service.js";
export { MailConsoleLayer } from "./services/mail/console.js";
export { NoopMailLayer } from "./services/mail/noop.js";
export {
  HttpResendClientLayer,
  type ResendClientApi,
  ResendClientService,
  ResendDeliveryError,
  ResendMailLayer,
} from "./services/mail/resend.js";

// Rate-limit port
export {
  CacheRateLimitLayer,
  RateLimitConfigLayer,
  RateLimitConfigService,
  RateLimitMiddleware,
  RateLimitMiddlewareLayer,
  RateLimitService,
} from "./services/rate-limit/service.js";
export type {
  RateLimitApi,
  RateLimitConfig,
  RateLimitDecision,
} from "./services/rate-limit/service.js";

// Storage port
export {
  cleanStorageKey,
  normalizeStoragePrefix,
  StorageService,
} from "./services/storage/service.js";
export type { StorageApi } from "./services/storage/service.js";

// Queue port
export { NoopQueueLayer, QueueError, QueueService } from "./services/queue/service.js";
export type { QueueApi, QueueHandler, QueueMessage } from "./services/queue/service.js";

// Notes port
export { generateNoteId, NotesRepository } from "./services/notes/repository.js";
export type { NotesRepositoryApi } from "./services/notes/repository.js";
export {
  DELETE_NOTE_BY_ID_SQL,
  INSERT_NOTE_SQL,
  NoteRowSchema,
  NoteRowsSchema,
  SELECT_ALL_NOTES_SQL,
  SELECT_NOTE_BY_ID_SQL,
  UPDATE_NOTE_SQL,
  toNote,
} from "./services/notes/sql.js";
export type { NoteRow } from "./services/notes/sql.js";

// Handlers, routes and middleware
export { handlers } from "./handlers.js";
export { HealthHandler } from "./handlers/health.js";
export { NotesHandler } from "./handlers/notes.js";
export { toInternalError } from "./handlers/errors.js";
export { routes } from "./routes.js";
export { CorsMiddleware } from "./middleware/cors.js";

// Static asset helpers
export { contentTypeFor, decodeAssetSegments, isApiPath } from "./http/static.js";
