import { formatBrl } from "@/utils/money"

import { forgetCharge } from "./charge-rows"
import { saleSubtotal, type SaleDraft } from "./sale-draft"
import { resolveDiscount, rowAmountCents } from "./sale-money"
import { saleProblem } from "./sale-request"

// What InfinitePay's app takes (the API checks the same, sales-domain
// `ChargeTerms`): R$ 1,00 at least, debit at once, credit in up to 12
// installments of R$ 1,00 at least.

export const MIN_CHARGE_CENTS = 100
const MAX_CHARGE_INSTALLMENTS = 12

/**
 * "3x de R$ 33,33": what each installment comes to, the cents left over
 * aside (InfinitePay's app decides where they go).
 *
 * @example installmentsWords(10_000, 3) // "3x de R$ 33,33"
 */
export function installmentsWords(cents: number, count: number): string {
  return `${count}x de ${formatBrl(Math.floor(cents / count))}`
}

/**
 * The installments a credit charge of `cents` can have, for a picker.
 *
 * @example installmentOptions(250).map((option) => option.value) // ["1", "2"]
 */
export function installmentOptions(
  cents: number
): { value: string; label: string }[] {
  const most = Math.floor(cents / MIN_CHARGE_CENTS)
  return Array.from(
    { length: Math.min(MAX_CHARGE_INSTALLMENTS, most) },
    (_, index) => ({
      value: String(index + 1),
      label: installmentsWords(cents, index + 1),
    })
  )
}

/**
 * Why InfinitePay's app wouldn't split `cents` in `count`, or null.
 *
 * @example installmentsProblem(250, 3) // "Cada parcela no InfinitePay tem de ser de R$ 1,00 ou mais. Escolha menos vezes."
 */
export function installmentsProblem(
  cents: number,
  count: number
): string | null {
  if (cents >= MIN_CHARGE_CENTS * count) return null
  return `Cada parcela no InfinitePay tem de ser de ${formatBrl(MIN_CHARGE_CENTS)} ou mais. Escolha menos vezes.`
}

/** The total of the sale as the screen shows it (an invalid discount takes nothing). */
export function saleTotal(draft: SaleDraft): number {
  const subtotal = saleSubtotal(draft)
  const discount = resolveDiscount(draft.discount, subtotal)
  return discount.ok ? subtotal - discount.cents : subtotal
}

/**
 * Why card row `index` can't be charged now, or null. The whole sale must
 * be ready first (items, discount, the other rows, fiado's customer): once
 * the card is charged, what is wrong in it costs a refund.
 *
 * @example chargeProblem(draft, 0, "2026-12-15") // "Falta R$ 10,00 para completar o total."
 */
export function chargeProblem(
  draft: SaleDraft,
  index: number,
  today: string
): string | null {
  const payments = forgetCharge(draft.payments, index)
  const problem = saleProblem({ ...draft, payments }, today)
  if (problem) return problem
  const cents = rowAmountCents(payments, index, saleTotal(draft))
  if (cents >= MIN_CHARGE_CENTS) return null
  return `O InfinitePay só cobra a partir de ${formatBrl(MIN_CHARGE_CENTS)}.`
}
