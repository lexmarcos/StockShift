import { mayBeRecorded } from "@/lib/sent-request"
import type { Sale } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { randomUuid } from "@/utils/random-uuid"

import { earlierSaleId } from "./earlier-sale"
import { newSaleDraft, type SaleDraft } from "./sale-draft"
import { rowCharge } from "./sale-money"

// "Finalizar venda" on the draft. The draft is locked on the device BEFORE
// the request goes out: a reload, a closed screen or another tab finds it
// waiting for an answer, and only the same request goes out again. Left
// open until the answer, a sale recorded while nobody was looking stayed
// editable with a used key, and the next items were "finished" as that sale
// and never recorded (2026-12-27).

/**
 * The draft as its sale goes out: locked, on the day it was sent
 * (tomorrow's "Tentar de novo" is still a sale of today).
 *
 * @example change(askingSale)
 */
export function askingSale(
  draft: SaleDraft,
  today: string = companyToday()
): SaleDraft {
  return { ...draft, uncertain: true, soldOn: draft.soldOn ?? today }
}

/** Whether a sale went out and nobody knows yet if it was made. */
export function awaitsSale(draft: SaleDraft): boolean {
  return draft.uncertain && draft.sent === undefined
}

/** What a failed send leaves, besides the error itself. */
export type SaleFailure = {
  error: unknown
  /** An earlier send with this key already had no answer. */
  retry: boolean
  /** The day she had picked before the first send (undefined = none). */
  pickedDay: string | undefined
  /** The sale the key had already made, when it could be read. */
  earlier: Sale | null
}

/**
 * The draft after its sale failed: still locked on the same key while the
 * sale may exist, else free again with a new one. A key that had already
 * made another sale: that one is kept to show (`earlier`), and the items
 * it sold leave the draft, so nothing is sold twice.
 *
 * @example settle(key, (d) => afterSaleFailure(d, failure))
 */
export function afterSaleFailure(
  draft: SaleDraft,
  failure: SaleFailure,
  newKey: () => string = randomUuid
): SaleDraft {
  const { error, retry, pickedDay, earlier } = failure
  const earlierId = earlierSaleId(error)
  if (earlierId === null && mayBeRecorded(error, retry)) return draft
  const free = {
    ...draft,
    uncertain: false,
    // A retry can't tell a day she picked from the one the first send had.
    soldOn: retry ? draft.soldOn : pickedDay,
    idempotencyKey: newKey(),
  }
  if (earlierId === null) return free
  // A cancelled sale gave its items back: they can be sold here.
  const sold = new Set(
    earlier?.status === "completed" ? earlier.lines.map((l) => l.code) : []
  )
  const lines = draft.lines.filter((line) => !sold.has(line.code))
  return {
    ...(lines.length > 0 ? { ...free, lines } : emptied(free)),
    earlier: {
      saleId: earlierId,
      totalCents: earlier?.total_cents ?? null,
      itemsTaken: draft.lines.length - lines.length,
    },
  }
}

/**
 * `draft` with every item gone to the earlier sale: a clean one, or its
 * discount and customer would wait here for someone else's sale. What
 * InfinitePay charged stays: it is hers to use or give back.
 */
function emptied(draft: SaleDraft): SaleDraft {
  const clean = newSaleDraft(() => draft.idempotencyKey)
  const charged = draft.payments.filter((row) => rowCharge(row) !== null)
  return {
    ...clean,
    storeId: draft.storeId,
    payments: charged.length > 0 ? charged : clean.payments,
  }
}
