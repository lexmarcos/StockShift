import { formatBrl } from "@/utils/money"

import { changeCharge, forgetCharge } from "./charge-rows"
import { saleTotal } from "./charge-terms"
import { paymentMethodLabel } from "./payment-methods"
import type { SaleDraft } from "./sale-draft"
import {
  isChosen,
  rowAmountCents,
  rowCharge,
  type PaymentRow,
} from "./sale-money"
import { saleProblem } from "./sale-request"

// What a sale paid by card still needs: InfinitePay's app has to charge a
// row, or it can be finished. The main button of "Nova venda" and the
// words of "Sim, aprovou" both come from here, so what a button says and
// what it does can't disagree. `offered`: InfinitePay's app is on this
// device (phones only).

/** What card row `index` takes (or would take again, once its charge is dead). */
export function chargeAmount(draft: SaleDraft, index: number): number {
  return rowAmountCents(
    forgetCharge(draft.payments, index),
    index,
    saleTotal(draft)
  )
}

/** A card row nobody charged: not in InfinitePay's app, nor (she says) elsewhere. */
function waitsForCharge(row: PaymentRow): boolean {
  return (
    (row.method === "debit_card" || row.method === "credit_card") &&
    rowCharge(row) === null &&
    row.otherMachine !== true
  )
}

/**
 * The card row to charge next in InfinitePay's app, or -1: not offered
 * here, nothing to pay, a sale already sent, or every card is dealt with.
 *
 * @example rowToCharge(draft, true) // 0
 */
export function rowToCharge(draft: SaleDraft, offered: boolean): number {
  if (!offered || draft.uncertain || saleTotal(draft) === 0) return -1
  return draft.payments.findIndex(waitsForCharge)
}

/**
 * What is missing before the sale can be finished, or null. Unlike
 * `saleProblem`, a card nobody charged counts: finishing would record
 * money that never came in.
 *
 * @example missingBeforeSale(draft, true, "2026-12-27") // "Falta cobrar R$ 40,00 no cartão de crédito."
 */
export function missingBeforeSale(
  draft: SaleDraft,
  offered: boolean,
  today: string
): string | null {
  const problem = saleProblem(draft, today)
  if (problem) return problem
  const index = rowToCharge(draft, offered)
  const row = draft.payments[index]
  if (!row || !isChosen(row)) return null
  const method = paymentMethodLabel(row.method).toLowerCase()
  return `Falta cobrar ${formatBrl(chargeAmount(draft, index))} no ${method}.`
}

/**
 * What would still be missing once the charge made with `key` is approved:
 * null = "Sim, aprovou" can finish the sale.
 *
 * @example missingOnceApproved(draft, charge.key, true, today) // null
 */
export function missingOnceApproved(
  draft: SaleDraft,
  key: string,
  offered: boolean,
  today: string
): string | null {
  const payments = changeCharge(draft.payments, key, { status: "approved" })
  return missingBeforeSale({ ...draft, payments }, offered, today)
}

/**
 * The cash and Pix that finishing the sale records as received besides the
 * card, or null.
 *
 * @example otherMoneyWords(draft) // "R$ 9,90 no Pix e R$ 10,00 em dinheiro"
 */
export function otherMoneyWords(draft: SaleDraft): string | null {
  const words = draft.payments.flatMap((row, index) => {
    if (row.method !== "cash" && row.method !== "pix") return []
    const amount = formatBrl(chargeAmount(draft, index))
    return [row.method === "pix" ? `${amount} no Pix` : `${amount} em dinheiro`]
  })
  return words.length > 0 ? words.join(" e ") : null
}
