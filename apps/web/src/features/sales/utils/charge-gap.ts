import { formatAmount } from "@/utils/money"

import { approvedCents } from "./charge-rows"
import { saleTotal } from "./charge-terms"
import { saleSubtotal, type SaleDraft } from "./sale-draft"
import { resolveDiscount, rowCents, rowCharge, rowsCents } from "./sale-money"

/**
 * After InfinitePay charged, the total moved (a store price, an item taken
 * off or added):
 * - `short`: the total is higher; the rest can be discounted or paid
 *   another way;
 * - `over`: the card alone paid more than the total; the money has to go
 *   back and be charged again.
 */
export type ChargeGap =
  | { kind: "short"; totalCents: number; paidCents: number; missing: number }
  | { kind: "over"; totalCents: number; chargedCents: number; extra: number }

/**
 * The gap an approved charge left, or null: none charged, nothing read yet
 * (a charge brought from "Cobranças sem venda"), it closes, or she is
 * still filling in the other rows.
 *
 * @example chargeGap(draft) // { kind: "short", totalCents: 10_500, paidCents: 10_000, missing: 500 }
 */
export function chargeGap(draft: SaleDraft): ChargeGap | null {
  const chargedCents = approvedCents(draft.payments)
  if (chargedCents === 0 || draft.lines.length === 0) return null
  const totalCents = saleTotal(draft)
  if (chargedCents > totalCents)
    return {
      kind: "over",
      totalCents,
      chargedCents,
      extra: chargedCents - totalCents,
    }
  const filling = draft.payments.some(
    (row) => rowCharge(row) === null && rowCents(row) === 0
  )
  const paidCents = rowsCents(draft.payments)
  if (filling || paidCents >= totalCents) return null
  return {
    kind: "short",
    totalCents,
    paidCents,
    missing: totalCents - paidCents,
  }
}

/**
 * The draft with `cents` more off the total, in reais (a percent becomes
 * what it was worth, plus the difference).
 *
 * @example discountMore(draft, 500).discount // { kind: "cents", text: "5,00" }
 */
export function discountMore(draft: SaleDraft, cents: number): SaleDraft {
  const discount = resolveDiscount(draft.discount, saleSubtotal(draft))
  const off = discount.ok ? discount.cents : 0
  return {
    ...draft,
    discount: { kind: "cents", text: formatAmount(off + cents) },
  }
}
