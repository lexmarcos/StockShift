import type { PaymentView } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { paymentMethodLabel } from "./payment-methods"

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
