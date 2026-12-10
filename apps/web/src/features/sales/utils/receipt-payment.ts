import type {
  AllocationView,
  CustomerAccount,
  ReceivedPayment,
} from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { allocatedInstallment } from "./account-words"
import { installmentName } from "./installment-words"
import { paymentMethodLabel } from "./payment-methods"
import {
  receiptRow,
  saleReference,
  storeWords,
  type ReceiptDocument,
  type ReceiptRow,
} from "./receipt-model"

// A fiado payment as a receipt: how much, how, what it settled and what
// the customer still owes. The balance printed is the account's today,
// dated: the API doesn't keep the balance right after each payment, and
// later sales or cancellations change it, so an old payment's receipt
// can't say what was owed then.

/**
 * What the customer owes now, with `payment` counted: the account read
 * after the payment already includes it; one read before (the screen
 * refetches after receiving) doesn't yet.
 *
 * @example balanceAfter(payment, account) // 5990
 */
export function balanceAfter(
  payment: ReceivedPayment,
  account: CustomerAccount
): number {
  if (account.payments.some((each) => each.id === payment.id))
    return account.balance_cents
  return Math.max(0, account.balance_cents - payment.amount_cents)
}

/**
 * The receipt of a payment towards a customer's fiado. `today` is the
 * company's day (`companyToday()`), the date of the balance printed.
 *
 * @example paymentReceipt(payment, account, { company: "Ana Cosméticos", today: "2026-12-10" })
 */
export function paymentReceipt(
  payment: ReceivedPayment,
  account: CustomerAccount,
  context: { company: string; today: string }
): ReceiptDocument {
  const reference = saleReference(payment.id)
  const balance = receiptRow(
    `Saldo do fiado em ${formatDay(context.today)}`,
    formatBrl(balanceAfter(payment, account)),
    { strong: true }
  )
  return {
    fileName: `recibo-pagamento-${reference}`,
    company: context.company,
    store: storeWords(payment.store.name),
    title: `Recibo de pagamento nº ${reference}`,
    moment: formatMoment(payment.received_at),
    customer: account.customer.name,
    sections: [
      { kind: "rows", heading: null, rows: receivedRows(payment) },
      {
        kind: "rows",
        heading: "Referente a",
        rows: payment.allocations.map((each) => allocationRow(each, account)),
      },
      { kind: "rows", heading: null, rows: [balance] },
    ],
  }
}

function receivedRows(payment: ReceivedPayment): ReceiptRow[] {
  return [
    receiptRow("Valor recebido", formatBrl(payment.amount_cents), {
      strong: true,
    }),
    receiptRow("Forma de pagamento", paymentMethodLabel(payment.method)),
  ]
}

/** "Parcela 2 de 3 da venda nº 3F9A2C", due date and, when partial, of how much. */
function allocationRow(
  allocation: AllocationView,
  account: CustomerAccount
): ReceiptRow {
  const line = allocatedInstallment(allocation, account)
  const name = line
    ? installmentName(allocation.number, line.installment_count)
    : `Parcela ${allocation.number}`
  const whole = line?.installment.amount_cents
  const partial =
    whole !== undefined && allocation.amount_cents < whole
      ? ` · parte da parcela de ${formatBrl(whole)}`
      : ""
  return receiptRow(
    `${name} da venda nº ${saleReference(allocation.sale_id)}`,
    formatBrl(allocation.amount_cents),
    { note: `vencimento ${formatDay(allocation.due_on)}${partial}` }
  )
}
