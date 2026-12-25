import type { CreateSaleRequest, MoneyRowRequest } from "@/types/api"
import { companyToday } from "@/utils/expiry"

import { businessDay, businessDayProblem } from "./business-day"
import { fiadoProblem } from "./installment-plan"
import { saleSubtotal, type SaleDraft } from "./sale-draft"
import {
  cardInstallmentsOf,
  fixedCharge,
  PAYMENT_WORDS,
  resolveDiscount,
  rowCharge,
  settleRows,
  type PaymentRow,
} from "./sale-money"

/**
 * The request for `draft`, or what stops it (in pt-BR). The client never
 * sends prices: the server prices the codes and checks the payments
 * against its own total. A sale typed in later says its day (`sold_on`),
 * which fiado's first due date counts from; `today` is the company's day
 * (the API checks both again on its own clock).
 *
 * @example saleRequest(newSaleDraft()) // "Leia a etiqueta de cada item vendido."
 */
export function saleRequest(
  draft: SaleDraft,
  today: string = companyToday()
): CreateSaleRequest | string {
  if (draft.storeId === null) return "Escolha a loja da venda."
  if (draft.lines.length === 0) return "Leia a etiqueta de cada item vendido."
  const day = businessDayProblem(draft.soldOn, today)
  if (day) return `Data da venda: ${day}`
  const subtotal = saleSubtotal(draft)
  const discount = resolveDiscount(draft.discount, subtotal)
  if (!discount.ok) return discount.message
  const charge = chargeRowProblem(draft.payments)
  if (charge) return charge
  const payments = settleRows(
    draft.payments,
    subtotal - discount.cents,
    PAYMENT_WORDS
  )
  if (!payments.ok) return payments.message
  const fiado = fiadoRowProblem(
    payments.rows,
    draft.customer !== null,
    businessDay(draft.soldOn, today)
  )
  if (fiado) return fiado
  return {
    store_id: draft.storeId,
    idempotency_key: draft.idempotencyKey,
    unit_codes: draft.lines.map((line) => line.code),
    customer_id: draft.customer?.id ?? null,
    discount: discount.request,
    payments: withCardInstallments(payments.rows, draft.payments),
    ...(draft.soldOn !== undefined && { sold_on: draft.soldOn }),
  }
}

/** What to send for `rows` (one request each, in order), credit with its installments. */
function withCardInstallments(
  requests: readonly MoneyRowRequest[],
  rows: readonly PaymentRow[]
): MoneyRowRequest[] {
  return requests.map((request, index) => {
    const count = cardInstallmentsOf(rows[index])
    return count === null ? request : { ...request, card_installments: count }
  })
}

/**
 * A charge in InfinitePay's app that doesn't pay: unanswered, or dead. It
 * never goes as a card charged on another machine, or the sale would count
 * money nobody received.
 */
function chargeRowProblem(rows: readonly PaymentRow[]): string | null {
  if (rows.some((row) => rowCharge(row)?.status === "open"))
    return "Diga primeiro se a cobrança no InfinitePay aprovou."
  if (rows.some((row) => rowCharge(row) !== null && fixedCharge(row) === null))
    return "Há uma cobrança do InfinitePay que não vale para esta venda. Cobre de novo ou mude a forma de pagamento."
  return null
}

/** What stops the fiado row going (no customer, bad terms), or null. */
function fiadoRowProblem(
  rows: readonly MoneyRowRequest[],
  hasCustomer: boolean,
  soldOn: string
): string | null {
  const fiado = rows.find((row) => row.method === "fiado")
  if (!fiado?.installments) return null
  const problem = fiadoProblem({
    amountCents: fiado.amount_cents,
    count: fiado.installments.count,
    firstDueOn: fiado.installments.first_due_on,
    hasCustomer,
    today: soldOn,
  })
  return problem?.message ?? null
}

/**
 * What's missing before "Finalizar venda", or null when the draft can go.
 *
 * @example saleProblem(newSaleDraft()) // "Leia a etiqueta de cada item vendido."
 */
export function saleProblem(
  draft: SaleDraft,
  today: string = companyToday()
): string | null {
  const request = saleRequest(draft, today)
  return typeof request === "string" ? request : null
}
