import type { z } from "zod"

import { problem } from "@/testing/fake-http"
import {
  discountCents,
  type createSaleBody,
  type FakeDiscount,
  type MoneyRow,
} from "@/testing/fake-sales-rules"
import type { StoredSale } from "@/testing/fake-sales-views"

// Whether a used key comes with the request that made its sale, as the API
// judges it (sales `app/sale_replay.rs`): every field, against what the
// sale recorded.

/** A sale's request, its codes, discount and note parsed. */
export type AskedSale = Omit<
  z.infer<typeof createSaleBody>,
  "discount" | "note" | "unit_codes"
> & { codes: readonly string[]; discount: FakeDiscount; note: string | null }

function rowFacts(row: MoneyRow): string {
  const terms = row.installments ?? null
  return JSON.stringify([
    row.method,
    row.amount_cents,
    row.charge_id ?? null,
    row.card_installments ?? null,
    terms && [terms.count, terms.first_due_on],
  ])
}

/**
 * The day may be said now and not then: a retry on the next day names the
 * one the first request left to the clock.
 */
function madeByRequest(sale: StoredSale, asked: AskedSale): boolean {
  const recordedOn = sale.soldAt.slice(0, 10)
  const same = [
    [sale.storeId, asked.store_id],
    [sale.customerId, asked.customer_id ?? null],
    [sale.note, asked.note],
    [sale.soldOn, asked.sold_on ?? recordedOn],
    [sale.discount, discountCents(asked.discount, sale.subtotal)],
    [
      sale.lines
        .map((line) => line.code)
        .toSorted()
        .join(),
      asked.codes.toSorted().join(),
    ],
    [sale.payments.map(rowFacts).join(), asked.payments.map(rowFacts).join()],
  ]
  return same.every(([recorded, now]) => recorded === now)
}

/**
 * The 409 for a key whose sale another request made (it names the sale), or
 * null when `asked` is that request again. The API before this rule, which
 * a new web may find during a deploy: `sales.ignoresOtherRequests`.
 *
 * @example otherRequest(sale, { ...input, codes, discount, note })
 */
export function otherRequest(
  sale: StoredSale,
  asked: AskedSale
): Response | null {
  if (madeByRequest(sale, asked)) return null
  return problem(
    409,
    `idempotency key ${asked.idempotency_key} was already used by another request, which made sale ${sale.id}`
  )
}
