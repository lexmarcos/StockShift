import { ApiError } from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/outcome-unknown"
import type { CreatePaymentLinkRequest } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { randomUuid } from "@/utils/random-uuid"

import { businessDay } from "./business-day"
import { MIN_CHARGE_CENTS, saleTotal } from "./charge-terms"
import { linksNotConfigured } from "./describe-payment-link-error"
import { DEFAULT_METHOD } from "./payment-methods"
import type { SaleDraft } from "./sale-draft"
import { rowCharge, type PaymentRow } from "./sale-money"
import { saleRequest } from "./sale-request"

// Charging the whole sale being made by a payment link. The link takes the
// place of the payment rows, and once asked for it may already hold the
// units: from then on only the same request with the same key goes out,
// until an answer says whether the link exists.

/** The link covers the whole total, whatever the rows say. */
const WHOLE_TOTAL: PaymentRow[] = [{ method: DEFAULT_METHOD, amount: "" }]

/**
 * The request for `draft`, or what stops it (in pt-BR). Never a price: the
 * server prices the codes. Never a day: the sale happens when it is paid.
 *
 * @example linkRequest(newSaleDraft()) // "Leia a etiqueta de cada item vendido."
 */
export function linkRequest(
  draft: SaleDraft
): CreatePaymentLinkRequest | string {
  const sale = saleRequest({
    ...draft,
    payments: WHOLE_TOTAL,
    soldOn: undefined,
  })
  if (typeof sale === "string") return sale
  return {
    store_id: sale.store_id,
    idempotency_key: sale.idempotency_key,
    unit_codes: sale.unit_codes,
    customer_id: sale.customer_id,
    discount: sale.discount,
    // A new sale has no note field; a repeat must say the same nothing.
    note: null,
  }
}

/**
 * Why the sale can't be charged by link now, or null. The payment rows
 * don't matter (the link replaces them) unless InfinitePay's app already
 * took money for one, or may have.
 *
 * @example linkProblem(draft) // "Leia a etiqueta de cada item vendido."
 */
export function linkProblem(
  draft: SaleDraft,
  today: string = companyToday()
): string | null {
  const charged = draft.payments.some((row) => {
    const status = rowCharge(row)?.status
    return status === "open" || status === "approved"
  })
  if (charged)
    return "Esta venda já tem uma cobrança no app do InfinitePay. Finalize a venda com ela ou tire a cobrança antes."
  if (businessDay(draft.soldOn, today) !== today)
    return "Um link é pago a partir de agora. Volte a data da venda para hoje."
  const request = linkRequest(draft)
  if (typeof request === "string") return request
  if (saleTotal(draft) < MIN_CHARGE_CENTS)
    return `O InfinitePay só cobra a partir de ${formatBrl(MIN_CHARGE_CENTS)}.`
  return null
}

/** Whether a link was asked for and nobody knows yet if it was made. */
export function awaitsLink(draft: SaleDraft): boolean {
  return draft.uncertain && draft.sent === "link"
}

/**
 * The draft as its link request goes out: locked before the answer, so a
 * reload halfway never frees it.
 */
export function askingLink(draft: SaleDraft): SaleDraft {
  return { ...draft, uncertain: true, sent: "link" }
}

/**
 * Statuses that are refused before the API looks for the key: on a retry
 * they say nothing about the first request.
 */
const SAYS_NOTHING_OF_THE_FIRST = new Set([401, 403, 408, 429])

/**
 * Whether the link may exist after `error`. `retry`: an earlier request
 * with this key already had no answer.
 *
 * @example linkMayExist(new NetworkError("/payment-links", cause), false) // true
 */
export function linkMayExist(error: unknown, retry: boolean): boolean {
  if (linksNotConfigured(error)) return false
  // No answer, or anything that went wrong reading it.
  if (!(error instanceof ApiError)) return true
  if (retry && SAYS_NOTHING_OF_THE_FIRST.has(error.status)) return true
  return outcomeUnknown(error)
}

/**
 * The draft after its link request failed: still locked on the same key
 * while the link may exist, else free again with a new one.
 *
 * @example change((d) => afterLinkFailure(d, error, false))
 */
export function afterLinkFailure(
  draft: SaleDraft,
  error: unknown,
  retry: boolean,
  newKey: () => string = randomUuid
): SaleDraft {
  if (linkMayExist(error, retry)) return askingLink(draft)
  const { sent: _sent, ...free } = draft
  return { ...free, uncertain: false, idempotencyKey: newKey() }
}
