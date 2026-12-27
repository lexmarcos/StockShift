import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/outcome-unknown"

// A sale, or a payment link, asked for with an idempotency key kept in the
// draft (`sale-sending.ts`, `payment-link-draft.ts`).

/**
 * Statuses that are refused before the API looks for the key: on a retry
 * they say nothing about the first request.
 */
const SAYS_NOTHING_OF_THE_FIRST = new Set([401, 403, 408, 429])

/**
 * Whether the request may have been recorded after `error`. `retry`: an
 * earlier one with this key already had no answer.
 *
 * @example mayBeRecorded(new ApiError(401, "authentication required", null), true) // true
 */
export function mayBeRecorded(error: unknown, retry: boolean): boolean {
  // No answer, or anything that went wrong reading it.
  if (!(error instanceof ApiError)) return true
  if (retry && SAYS_NOTHING_OF_THE_FIRST.has(error.status)) return true
  return outcomeUnknown(error)
}
