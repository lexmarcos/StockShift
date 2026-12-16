// zod/mini, not zod: this file is in the login's JS (CLAUDE.md "Bundle
// budget"). `$ZodType` is what both builds' schemas share, so endpoint files
// may pass either.
import * as z from "zod/mini"

import { env } from "@/config/env"

/**
 * The API answered with an error status. `detail` is the API's English text:
 * for logs and tests only — screens map `status` to pt-BR copy.
 */
export class ApiError extends Error {
  readonly status: number
  readonly detail: string
  /** From `Retry-After` on 429/503, in seconds; null when absent. */
  readonly retryAfterSeconds: number | null

  constructor(
    status: number,
    detail: string,
    retryAfterSeconds: number | null
  ) {
    super(`API answered ${status}: ${detail}`)
    this.name = "ApiError"
    this.status = status
    this.detail = detail
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** The request never got an answer (offline, DNS, API or proxy down). */
export class NetworkError extends Error {
  constructor(path: string, cause: unknown) {
    super(`no response from ${path}`, { cause })
    this.name = "NetworkError"
  }
}

/**
 * `Retry-After` in seconds. Accepts both forms the HTTP spec allows
 * (delta-seconds and an HTTP date); anything else is null.
 *
 * @example parseRetryAfter("900") // 900
 */
export function parseRetryAfter(
  header: string | null,
  now: Date = new Date()
): number | null {
  if (header === null || header.trim() === "") return null
  if (/^\d+$/.test(header.trim())) return Number(header.trim())
  const date = Date.parse(header)
  if (Number.isNaN(date)) return null
  return Math.max(0, Math.ceil((date - now.getTime()) / 1000))
}

const problemSchema = z.object({ detail: z.string() })

async function readProblemDetail(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null)
  const parsed = z.safeParse(problemSchema, body)
  return parsed.success ? parsed.data.detail : response.statusText
}

/** The API answered 2xx with a body that doesn't match the contract. */
export class UnexpectedResponseError extends Error {
  constructor(path: string, cause: z.core.$ZodError) {
    super(
      `${path} answered a body that doesn't match its schema: ${cause.message}`,
      { cause }
    )
    this.name = "UnexpectedResponseError"
  }
}

/** Per-request options. */
export type RequestOptions = {
  /**
   * This call reads a 401 as its own answer, not as "the session ended"
   * (logout: the session being gone is what it wants). Skips the 401 listeners.
   */
  ownsUnauthorized?: boolean
}

type UnauthorizedListener = (path: string) => void

const unauthorizedListeners = new Set<UnauthorizedListener>()

/**
 * Calls `listener` with the path of every 401 the API answers (except calls
 * marked `ownsUnauthorized`), before the request rejects. The single place
 * that learns a session ended (CLAUDE.md "Global 401"). Returns the
 * unsubscribe function, so it fits a `useEffect`.
 *
 * @example useEffect(() => onUnauthorized(() => endExpiredSession(queryClient, notify)), [])
 */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener)
  return () => {
    unauthorizedListeners.delete(listener)
  }
}

// FormData (file uploads) goes as multipart: the browser writes the
// Content-Type with its boundary, so it must not be set here.
function contentType(body: unknown): Record<string, string> {
  if (body === undefined || body instanceof FormData) return {}
  return { "Content-Type": "application/json" }
}

function encodeBody(body: unknown): BodyInit | undefined {
  if (body === undefined || body instanceof FormData) return body
  return JSON.stringify(body)
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  options: RequestOptions = {}
): Promise<Response> {
  const url = new URL(`${env.apiUrl}${path}`, window.location.origin)
  let response: Response
  try {
    response = await fetch(url, {
      method,
      // Session cookie is HttpOnly and first-party (same origin via the proxy).
      credentials: "same-origin",
      headers: { Accept: "application/json", ...contentType(body) },
      body: encodeBody(body),
    })
  } catch (cause) {
    throw new NetworkError(path, cause)
  }
  if (response.status === 401 && !options.ownsUnauthorized) {
    unauthorizedListeners.forEach((listener) => listener(path))
  }
  if (!response.ok) {
    const retryAfter = parseRetryAfter(response.headers.get("Retry-After"))
    throw new ApiError(
      response.status,
      await readProblemDetail(response),
      retryAfter
    )
  }
  return response
}

async function parseBody<T>(
  path: string,
  response: Response,
  schema: z.core.$ZodType<T>
): Promise<T> {
  const body: unknown = await response.json()
  const parsed = z.safeParse(schema, body)
  if (!parsed.success) throw new UnexpectedResponseError(path, parsed.error)
  return parsed.data
}

/**
 * The only HTTP client. Endpoint code imports it directly (documented
 * exception to "inject via parameter", CLAUDE.md "API layer"); tests swap the
 * network with MSW instead of swapping this module. Response bodies are
 * parsed with a zod schema typed against `types/api.ts`, never cast.
 *
 * @example const me = await api.get("/auth/me", meResponseSchema)
 */
export const api = {
  get: async <T>(path: string, schema: z.core.$ZodType<T>): Promise<T> =>
    parseBody(path, await send("GET", path), schema),
  /** For writes that answer without a body (201/204). */
  post: async (
    path: string,
    body?: unknown,
    options?: RequestOptions
  ): Promise<void> => {
    await send("POST", path, body, options)
  },
  /** For writes that answer with a body (`POST /users` → the created user). */
  postFor: async <T>(
    path: string,
    body: unknown,
    schema: z.core.$ZodType<T>
  ): Promise<T> => parseBody(path, await send("POST", path, body), schema),
  /**
   * Multipart upload answering with a body (`POST /catalog/products/{id}/photos`).
   *
   * @example await api.upload(`/catalog/products/${id}/photos`, form, photoSchema)
   */
  upload: async <T>(
    path: string,
    form: FormData,
    schema: z.core.$ZodType<T>
  ): Promise<T> => parseBody(path, await send("POST", path, form), schema),
  patch: async <T>(
    path: string,
    body: unknown,
    schema: z.core.$ZodType<T>
  ): Promise<T> => parseBody(path, await send("PATCH", path, body), schema),
  /**
   * A PUT whose answer body the screen doesn't read (it refetches instead):
   * `PUT /stores/{id}/members`, `PUT /stores/{id}/prices/{variant}`.
   *
   * @example await api.put(`/stores/${id}/members`, { user_ids })
   */
  put: async (path: string, body: unknown): Promise<void> => {
    await send("PUT", path, body)
  },
  delete: async (path: string): Promise<void> => {
    await send("DELETE", path)
  },
}
