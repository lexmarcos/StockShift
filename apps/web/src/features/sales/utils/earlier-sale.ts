import { ApiError } from "@/lib/api-client"
import type {
  CreateSaleRequest,
  MoneyRowRequest,
  Sale,
  SalePaymentView,
} from "@/types/api"

// The key of a sale being sent may already have made another one: a draft
// saved by a version that didn't lock it before sending, or two tabs. The
// API refuses it (409) naming that sale; an API from before that rule
// answers with the other sale, as if it were this one.

/** The API answered `POST /sales` with a sale this request didn't make. */
export class OtherSaleAnswered extends Error {
  readonly saleId: string

  constructor(saleId: string) {
    super(`POST /sales answered sale ${saleId}, made by another request`)
    this.name = "OtherSaleAnswered"
    this.saleId = saleId
  }
}

/**
 * The sale the key had already made, when the API refused the request for
 * it (or answered with it), or null for another error. Then nothing of this
 * request was recorded.
 *
 * @example earlierSaleId(new ApiError(409, "idempotency key k was already used by another request, which made sale s-1", null)) // "s-1"
 */
export function earlierSaleId(error: unknown): string | null {
  if (error instanceof OtherSaleAnswered) return error.saleId
  if (!(error instanceof ApiError) || error.status !== 409) return null
  return (
    /^idempotency key \S+ was already used by another request, which made sale (\S+)$/.exec(
      error.detail
    )?.[1] ?? null
  )
}

/**
 * Whether `sale` is what `request` asked for: store, items, customer and
 * payments (which add up to the total, so the discount is in them). Not the
 * day: a retry names the one its first send left to the API's clock, which
 * may have been another at midnight.
 *
 * @example madeBy(request, await getSale(id))
 */
export function madeBy(request: CreateSaleRequest, sale: Sale): boolean {
  const asked = request.unit_codes.toSorted().join()
  const sold = sale.lines
    .map((line) => line.code)
    .toSorted()
    .join()
  return (
    asked === sold &&
    request.store_id === sale.store.id &&
    (request.customer_id ?? null) === (sale.customer?.id ?? null) &&
    request.payments.length === sale.payments.length &&
    request.payments.every((row, index) =>
      paidBy(row, sale.payments[index], sale)
    )
  )
}

function paidBy(
  row: MoneyRowRequest,
  paid: SalePaymentView | undefined,
  sale: Sale
): boolean {
  if (!paid) return false
  const plan = sale.fiado?.installments ?? []
  return (
    row.method === paid.method &&
    row.amount_cents === paid.amount_cents &&
    (row.charge_id ?? null) === (paid.charge?.id ?? null) &&
    (row.card_installments == null ||
      row.card_installments === paid.card_installments) &&
    (row.installments == null ||
      (row.installments.count === plan.length &&
        row.installments.first_due_on === plan[0]?.due_on))
  )
}
