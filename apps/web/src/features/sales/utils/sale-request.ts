import type { CreateSaleRequest, MoneyRowRequest } from "@/types/api"
import { companyToday } from "@/utils/expiry"

import { fiadoProblem } from "./installment-plan"
import { saleSubtotal, type SaleDraft } from "./sale-draft"
import { PAYMENT_WORDS, resolveDiscount, settleRows } from "./sale-money"

/**
 * The request for `draft`, or what stops it (in pt-BR). The client never
 * sends prices: the server prices the codes and checks the payments
 * against its own total. `today` is the sale's day, for fiado's first due
 * date (the API checks it again on its own clock).
 *
 * @example saleRequest(newSaleDraft()) // "Leia a etiqueta de cada item vendido."
 */
export function saleRequest(
  draft: SaleDraft,
  today: string = companyToday()
): CreateSaleRequest | string {
  if (draft.storeId === null) return "Escolha a loja da venda."
  if (draft.lines.length === 0) return "Leia a etiqueta de cada item vendido."
  const subtotal = saleSubtotal(draft)
  const discount = resolveDiscount(draft.discount, subtotal)
  if (!discount.ok) return discount.message
  const payments = settleRows(
    draft.payments,
    subtotal - discount.cents,
    PAYMENT_WORDS
  )
  if (!payments.ok) return payments.message
  const fiado = fiadoRowProblem(payments.rows, draft.customer !== null, today)
  if (fiado) return fiado
  return {
    store_id: draft.storeId,
    idempotency_key: draft.idempotencyKey,
    unit_codes: draft.lines.map((line) => line.code),
    customer_id: draft.customer?.id ?? null,
    discount: discount.request,
    payments: payments.rows,
  }
}

/** What stops the fiado row going (no customer, bad terms), or null. */
function fiadoRowProblem(
  rows: readonly MoneyRowRequest[],
  hasCustomer: boolean,
  today: string
): string | null {
  const fiado = rows.find((row) => row.method === "fiado")
  if (!fiado?.installments) return null
  const problem = fiadoProblem({
    amountCents: fiado.amount_cents,
    count: fiado.installments.count,
    firstDueOn: fiado.installments.first_due_on,
    hasCustomer,
    today,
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
