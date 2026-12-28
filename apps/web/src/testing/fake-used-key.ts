import { problem } from "@/testing/fake-http"

// What the API says of an idempotency key another request used (409; its
// inventory and sales `app/error.rs`, `KeyMade` and `KeyReused`). Whether a
// request is the one that used the key is each fake's: it compares the whole
// request with what was recorded. `InventoryStore.ignoresOtherRequests`:
// the API from before 2026-12-27, which compared nothing and answered with
// the key's record; a new web may find it during a deploy.

/** The caller sees the record the key made: it is named. */
export function keyMade(
  key: string,
  made: "entry" | "transfer" | "write-off" | "count" | "payment" | "old debt",
  id: string
): Response {
  return problem(
    409,
    `idempotency key ${key} was already used by another request, which made ${made} ${id}`
  )
}

/** The key made something the caller can't see. */
export function keyReused(key: string): Response {
  return problem(
    409,
    `idempotency key ${key} was already used by another request`
  )
}

/**
 * Whether two sets of facts, each in the same order, are the same.
 *
 * @example sameFacts([entry.store.id, entry.kind], [input.store_id, input.kind ?? "purchase"])
 */
export function sameFacts(
  recorded: readonly unknown[],
  asked: readonly unknown[]
): boolean {
  return JSON.stringify(recorded) === JSON.stringify(asked)
}
