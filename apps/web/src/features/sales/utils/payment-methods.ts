import type { PaymentMethodView } from "@/types/api"

// How a sale is paid. The API knows five methods; "fiado" (on credit, paid
// later in installments) is refused until the installments slice, so it's
// listed with `offered: false`: its label still names it wherever the API
// returns it, and offering it later is this flag plus the row's extra
// fields (see `PaymentRow` in `sale-draft.ts`).

export type PaymentMethod = PaymentMethodView

/** A method she can pick today. */
export type OfferedMethod = Exclude<PaymentMethod, "fiado">

type MethodInfo = { value: PaymentMethod; label: string; offered: boolean }

const METHODS: readonly MethodInfo[] = [
  { value: "cash", label: "Dinheiro", offered: true },
  { value: "pix", label: "Pix", offered: true },
  { value: "debit_card", label: "Cartão de débito", offered: true },
  { value: "credit_card", label: "Cartão de crédito", offered: true },
  { value: "fiado", label: "Fiado", offered: false },
]

/** The methods to pick from, in the order she sees them. */
export const OFFERED_METHODS: readonly {
  value: OfferedMethod
  label: string
}[] = METHODS.filter(
  (method): method is MethodInfo & { value: OfferedMethod } =>
    method.offered && method.value !== "fiado"
).map(({ value, label }) => ({ value, label }))

/** The method a sale starts with. */
export const DEFAULT_METHOD: OfferedMethod = "pix"

/**
 * @example paymentMethodLabel("debit_card") // "Cartão de débito"
 */
export function paymentMethodLabel(method: PaymentMethod): string {
  return METHODS.find((m) => m.value === method)?.label ?? method
}

/**
 * Whether `value` is a method she can pick (a saved draft or a select's
 * value is only a string).
 *
 * @example isOfferedMethod("fiado") // false
 */
export function isOfferedMethod(value: string): value is OfferedMethod {
  return OFFERED_METHODS.some((method) => method.value === value)
}

/** At most this many payment (or refund) rows (the API's `MAX_PAYMENTS`). */
export const MAX_PAYMENT_ROWS = 10
