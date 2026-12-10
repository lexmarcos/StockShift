import type { CreateSaleRequest } from "@/types/api"

import { saleSubtotal, type SaleDraft } from "./sale-draft"
import { PAYMENT_WORDS, resolveDiscount, settleRows } from "./sale-money"

/**
 * The request for `draft`, or what stops it (in pt-BR). The client never
 * sends prices: the server prices the codes and checks the payments
 * against its own total.
 *
 * @example saleRequest(newSaleDraft()) // "Leia a etiqueta de cada item vendido."
 */
export function saleRequest(draft: SaleDraft): CreateSaleRequest | string {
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
  return {
    store_id: draft.storeId,
    idempotency_key: draft.idempotencyKey,
    unit_codes: draft.lines.map((line) => line.code),
    customer_id: draft.customer?.id ?? null,
    discount: discount.request,
    payments: payments.rows,
  }
}

/**
 * What's missing before "Finalizar venda", or null when the draft can go.
 *
 * @example saleProblem(newSaleDraft()) // "Leia a etiqueta de cada item vendido."
 */
export function saleProblem(draft: SaleDraft): string | null {
  const request = saleRequest(draft)
  return typeof request === "string" ? request : null
}
