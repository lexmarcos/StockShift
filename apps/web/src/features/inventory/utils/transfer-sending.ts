import { earlierRecordId, mayBeRecorded } from "@/lib/sent-request"
import type { CreateTransferRequest, Transfer } from "@/types/api"
import { randomUuid } from "@/utils/random-uuid"

import type { TransferDraft } from "./transfer-draft"

// "Transferir" on the draft: locked on the device BEFORE the request goes
// out, like an entry (`utils/entry-sending.ts`). What an earlier transfer
// took is known unit by unit here: a label is one unit.

/** The draft as its transfer goes out. @example change(askingTransfer) */
export function askingTransfer(draft: TransferDraft): TransferDraft {
  return { ...draft, uncertain: true }
}

/**
 * The `POST /stock/transfers` body, or null when a store or the units are
 * still missing.
 *
 * @example transferRequest(draft) // { idempotency_key, from_store_id, to_store_id, unit_codes }
 */
export function transferRequest(
  draft: TransferDraft
): CreateTransferRequest | null {
  if (!draft.fromStoreId || !draft.toStoreId || draft.codes.length === 0)
    return null
  return {
    idempotency_key: draft.idempotencyKey,
    from_store_id: draft.fromStoreId,
    to_store_id: draft.toStoreId,
    unit_codes: draft.codes,
  }
}

/** What a failed send leaves, besides the error itself. */
export type TransferFailure = {
  error: unknown
  /** An earlier send with this key already had no answer. */
  retry: boolean
  /** The transfer the key had already made, when it could be read. */
  earlier: Transfer | null
}

/**
 * The draft after its transfer failed: still locked on the same key while
 * the transfer may exist, else free again with a new one. A key that had
 * already made another transfer: that one is kept to show (`earlier`), and
 * the units it took leave the list; one that came back to the origin may go
 * again.
 *
 * @example settle(key, (d) => afterTransferFailure(d, failure))
 */
export function afterTransferFailure(
  draft: TransferDraft,
  failure: TransferFailure,
  newKey: () => string = randomUuid
): TransferDraft {
  const { error, retry, earlier } = failure
  const transferId = earlierRecordId(error, "transfer")
  if (transferId === null && mayBeRecorded(error, retry)) return draft
  const free = { ...draft, uncertain: false, idempotencyKey: newKey() }
  if (transferId === null) return free
  const gone = new Set(
    earlier?.units.filter((u) => u.state !== "returned").map((u) => u.code)
  )
  const codes = draft.codes.filter((code) => !gone.has(code))
  return {
    ...free,
    codes,
    earlier: {
      transferId,
      units: earlier && earlier.units.length,
      taken: draft.codes.length - codes.length,
    },
  }
}

/**
 * Whether `transfer` is what `request` asked for: the stores and the units,
 * in any order.
 *
 * @example transferMadeBy(request, await getTransfer(id))
 */
export function transferMadeBy(
  request: CreateTransferRequest,
  transfer: Transfer
): boolean {
  const asked = new Set(request.unit_codes)
  return (
    request.from_store_id === transfer.from_store.id &&
    request.to_store_id === transfer.to_store.id &&
    asked.size === transfer.units.length &&
    transfer.units.every((unit) => asked.has(unit.code))
  )
}
