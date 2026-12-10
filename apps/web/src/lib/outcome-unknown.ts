import {
  ApiError,
  NetworkError,
  UnexpectedResponseError,
} from "@/lib/api-client"

// Its own module, not `api-error-message.ts`: only signed-in writes ask
// this, and the login's JS stays within its budget (CLAUDE.md "Bundle
// budget").

/**
 * Whether a failed write may still have been recorded: no answer, a server
 * error, or an answer we couldn't read. Then a retry must reuse the
 * idempotency key; a 4xx recorded nothing.
 *
 * @example outcomeUnknown(new NetworkError("/sales", cause)) // true
 */
export function outcomeUnknown(error: unknown): boolean {
  if (error instanceof NetworkError) return true
  if (error instanceof UnexpectedResponseError) return true
  return error instanceof ApiError && error.status >= 500
}
