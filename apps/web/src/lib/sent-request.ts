import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/outcome-unknown"

// What an answer says about a write sent with an idempotency key: whether it
// may have been recorded, and whether the key had already recorded something
// else. The key lives in a draft on the device, locked before the request
// goes out (`hooks/use-saved-draft.ts`).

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

/** What a key can have recorded, as the API's 409 names it. */
export type RecordKind =
  | "sale"
  | "entry"
  | "transfer"
  | "write-off"
  | "payment"
  | "old debt"

/**
 * The API answered a write with a record this request didn't make: one from
 * before it compared them (2026-12-27) answers a used key with whatever it
 * had recorded.
 */
export class OtherRecordAnswered extends Error {
  readonly made: RecordKind
  readonly recordId: string

  constructor(made: RecordKind, recordId: string) {
    super(`the API answered ${made} ${recordId}, made by another request`)
    this.name = "OtherRecordAnswered"
    this.made = made
    this.recordId = recordId
  }
}

const KEY_USED = /^idempotency key \S+ was already used by another request/

/**
 * Whether the key belongs to another request (409, or an older API's answer):
 * nothing of this one was recorded, and only a new key gets it recorded.
 *
 * @example keyUsed(new ApiError(409, "idempotency key k was already used by another request", null)) // true
 */
export function keyUsed(error: unknown): boolean {
  if (error instanceof OtherRecordAnswered) return true
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    KEY_USED.test(error.detail)
  )
}

/**
 * The `made` the key had already recorded, or null for another error, or
 * when it is one she can't see (the API names none).
 *
 * @example earlierRecordId(new ApiError(409, "idempotency key k was already used by another request, which made entry e-1", null), "entry") // "e-1"
 */
export function earlierRecordId(
  error: unknown,
  made: RecordKind
): string | null {
  if (error instanceof OtherRecordAnswered)
    return error.made === made ? error.recordId : null
  if (!(error instanceof ApiError) || !keyUsed(error)) return null
  const names = `, which made ${made} `
  const at = error.detail.indexOf(names)
  return at === -1 ? null : error.detail.slice(at + names.length)
}
