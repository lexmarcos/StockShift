import type { PaymentView, SalePaymentView } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { cardWords, paymentMethodLabel } from "./payment-methods"

/**
 * A signed amount: profit can be negative (sold below cost).
 *
 * @example signedBrl(-3000) // "− R$ 30,00"
 */
export function signedBrl(cents: number): string {
  return cents < 0 ? `− ${formatBrl(-cents)}` : formatBrl(cents)
}

/**
 * One payment or refund as she reads it.
 *
 * @example paymentWords({ method: "pix", amount_cents: 15990 }) // "Pix · R$ 159,90"
 */
export function paymentWords(payment: PaymentView): string {
  return `${paymentMethodLabel(payment.method)} · ${formatBrl(payment.amount_cents)}`
}

/**
 * A sale's payment as she reads it: a credit card's with its installments;
 * one made by a payment link says so.
 *
 * @example salePaymentWords(payment) // "Link InfinitePay · Pix · R$ 159,90"
 */
export function salePaymentWords(payment: SalePaymentView): string {
  const words = `${cardWords(payment.method, payment.card_installments)} · ${formatBrl(payment.amount_cents)}`
  return payment.payment_link ? `Link InfinitePay · ${words}` : words
}

/**
 * The InfinitePay charge a payment was made with, or null, with the
 * authorization code when its app brought one (its installments are in
 * `salePaymentWords`).
 *
 * @example chargeNote(payment) // "InfinitePay · autorização QDSLRR"
 */
export function chargeNote(payment: SalePaymentView): string | null {
  const { charge } = payment
  if (!charge) return null
  return charge.aut ? `InfinitePay · autorização ${charge.aut}` : "InfinitePay"
}

/**
 * What InfinitePay charged of a sale, by its app or by a payment link, in
 * cents: it goes back in its app.
 */
export function infinitePayCents(payments: readonly SalePaymentView[]): number {
  return payments.reduce(
    (sum, payment) =>
      payment.charge || payment.payment_link ? sum + payment.amount_cents : sum,
    0
  )
}

/**
 * What a cancellation must give back: every payment but fiado (on credit,
 * nothing came in then), plus what the customer has paid of this sale's
 * installments since (`fiadoPaidCents`: the sale's `fiado.paid_cents`, as
 * the API sent it). Mirrors the API's `sales_received_cents`.
 *
 * @example receivedCents([{ method: "pix", amount_cents: 100 }, { method: "fiado", amount_cents: 900 }], 300) // 400
 */
export function receivedCents(
  payments: readonly PaymentView[],
  fiadoPaidCents = 0
): number {
  return payments
    .filter((payment) => payment.method !== "fiado")
    .reduce((sum, payment) => sum + payment.amount_cents, fiadoPaidCents)
}
