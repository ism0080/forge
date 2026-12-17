import type { CreateNoteInput, UpdateNoteInput } from "@app/core";
import { NoteId } from "@app/core";
import { Effect, Predicate } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api } from "@app/core/api";

export interface AppClientOptions {
  readonly baseUrl: string;
  readonly token?: string;
  readonly fetch?: typeof globalThis.fetch;
}

const normalizeBaseUrl = (baseUrl: string): string => baseUrl.replace(/\/+$/, "");

interface ErrorCodeByTag {
  readonly [tag: string]: string;
}

export class AppApiError extends Error {
  readonly code: string;

  constructor(code: string, options?: { readonly cause?: unknown }) {
    super(code, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AppApiError";
    this.code = code;
  }
}

const ERROR_CODE_BY_TAG: ErrorCodeByTag = {
  NoteNotFoundError: "note not found",
  UnauthorizedError: "unauthorized",
  InternalError: "internal error",
  DbOperationError: "database error",
  StorageError: "storage error",
  StorageNotFoundError: "storage not found",
};

const errorCode = (cause: unknown): string => {
  if (Predicate.isObject(cause)) {
    if (Predicate.isString(cause._tag)) {
      const mapped = ERROR_CODE_BY_TAG[cause._tag];
      if (mapped !== undefined) {
        return mapped;
      }
      const message = cause.message;
      if (Predicate.isString(message) && message.length > 0) {
        return message;
      }
      return cause._tag;
    }
    if (Predicate.isString(cause.error)) {
      return cause.error;
    }
  }
  if (cause instanceof Error) {
    return cause.message;
  }
  return "unknown error";
};

const toAppApiError = (cause: unknown): AppApiError =>
  cause instanceof AppApiError ? cause : new AppApiError(errorCode(cause), { cause });

const run = <A>(
  effect: Effect.Effect<A, unknown>,
  fetchImpl?: typeof globalThis.fetch,
): Promise<A> => {
  const program = effect.pipe(Effect.mapError(toAppApiError));
  if (fetchImpl === undefined) {
    return Effect.runPromise(program);
  }
  return Effect.runPromise(program.pipe(Effect.provideService(FetchHttpClient.Fetch, fetchImpl)));
};

export const createClient = ({ baseUrl, token, fetch: fetchImpl }: AppClientOptions) => {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  const client = Effect.runSync(
    HttpApiClient.make(Api, {
      baseUrl: normalizedBaseUrl,
      transformClient: (httpClient) =>
        token !== undefined && token.length > 0
          ? httpClient.pipe(HttpClient.mapRequest(HttpClientRequest.bearerToken(token)))
          : httpClient,
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  );

  return {
    health: {
      get: () => run(client["server.health"]["health.get"]({}), fetchImpl),
    },
    notes: {
      list: () => run(client.notes["notes.list"]({}), fetchImpl),
      get: (id: string) =>
        run(client.notes["notes.get"]({ params: { id: NoteId.make(id) } }), fetchImpl),
      create: (input: CreateNoteInput) =>
        run(client.notes["notes.create"]({ payload: input }), fetchImpl),
      update: (id: string, input: UpdateNoteInput) =>
        run(
          client.notes["notes.update"]({
            params: { id: NoteId.make(id) },
            payload: input,
          }),
          fetchImpl,
        ),
      delete: (id: string) =>
        run(client.notes["notes.delete"]({ params: { id: NoteId.make(id) } }), fetchImpl),
    },
  };
};

export type AppClient = ReturnType<typeof createClient>;
