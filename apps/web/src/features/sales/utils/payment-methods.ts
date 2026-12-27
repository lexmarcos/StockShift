import type { PaymentMethodView } from "@/types/api"

// How money moves. The API knows five methods: four take the money now
// (cash, Pix, cards); "fiado" puts it on the customer's account, paid later
// in monthly installments. Fiado is offered only among a sale's payments:
// a cancellation's refunds and what a customer pays towards their fiado
// are always money now (the API refuses fiado there).

export type PaymentMethod = PaymentMethodView

/** A method that takes the money now: refunds, receiving, a sale's other rows. */
export type OfferedMethod = Exclude<PaymentMethod, "fiado">

type MethodInfo = { value: PaymentMethod; label: string }

const METHODS: readonly MethodInfo[] = [
  { value: "cash", label: "Dinheiro" },
  { value: "pix", label: "Pix" },
  { value: "debit_card", label: "Cartão de débito" },
  { value: "credit_card", label: "Cartão de crédito" },
  { value: "fiado", label: "Fiado" },
]

/** The methods that take the money now, in the order she sees them. */
export const OFFERED_METHODS: readonly {
  value: OfferedMethod
  label: string
}[] = METHODS.filter(
  (method): method is MethodInfo & { value: OfferedMethod } =>
    method.value !== "fiado"
)

/**
 * What receiving a fiado payment starts on, and giving one back when a sale
 * is cancelled. A sale being made has none: its rows start unchosen
 * (`UnchosenRow`), and she picks each one.
 */
export const DEFAULT_METHOD: OfferedMethod = "pix"

/**
 * @example paymentMethodLabel("debit_card") // "Cartão de débito"
 */
export function paymentMethodLabel(method: PaymentMethod): string {
  return METHODS.find((m) => m.value === method)?.label ?? method
}

/**
 * A payment's method, a credit card's with its installments. A credit card
 * without them ("Cartão de crédito") is one nobody recorded: made before
 * the app asked, or a payment link confirmed by hand.
 *
 * @example cardWords("credit_card", 3) // "Cartão de crédito em 3x"
 */
export function cardWords(
  method: PaymentMethod,
  installments: number | null | undefined
): string {
  const label = paymentMethodLabel(method)
  return method === "credit_card" && installments
    ? `${label} em ${installments}x`
    : label
}

/** The most a card splits a payment in (the API's `MAX_CARD_INSTALLMENTS`). */
export const MAX_CARD_INSTALLMENTS = 12

/**
 * Whether `value` is a method that takes the money now (a saved draft or a
 * select's value is only a string).
 *
 * @example isOfferedMethod("fiado") // false
 */
export function isOfferedMethod(value: string): value is OfferedMethod {
  return OFFERED_METHODS.some((method) => method.value === value)
}

/** At most this many payment (or refund) rows (the API's `MAX_PAYMENTS`). */
export const MAX_PAYMENT_ROWS = 10
