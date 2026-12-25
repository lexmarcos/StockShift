import type { FiadoView, Sale, SalePaymentView } from "@/types/api"
import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

import { happenedWhen } from "./business-day"
import { installmentName, installmentStateWords } from "./installment-words"
import { cardWords } from "./payment-methods"
import {
  groupItems,
  receiptRow,
  saleReference,
  storeWords,
  type ReceiptDocument,
  type ReceiptRow,
  type ReceiptSection,
} from "./receipt-model"

// A completed sale as a receipt: items, totals, payments and, on fiado,
// the installments as the API sends them now (states and what is still
// owed come from the API, never re-derived here).

/**
 * The receipt of a completed sale, for the customer.
 *
 * @example saleReceipt(sale, user.company_name).title // "Recibo de venda nº 3F9A2C"
 */
export function saleReceipt(sale: Sale, company: string): ReceiptDocument {
  const reference = saleReference(sale.id)
  return {
    fileName: `recibo-venda-${reference}`,
    company,
    store: storeWords(sale.store.name),
    title: `Recibo de venda nº ${reference}`,
    moment: happenedWhen(sale.sold_on, sale.sold_at),
    customer: sale.customer?.name ?? null,
    sections: [
      { kind: "items", items: groupItems(sale.lines) },
      { kind: "rows", heading: null, rows: totalRows(sale) },
      { kind: "rows", heading: "Pagamento", rows: paymentRows(sale) },
      ...fiadoSections(sale.fiado ?? null),
    ],
  }
}

/** Subtotal and discount only when there was a discount; the total always. */
function totalRows(sale: Sale): ReceiptRow[] {
  const total = receiptRow("Total", formatBrl(sale.total_cents), {
    strong: true,
  })
  if (sale.discount_cents === 0) return [total]
  return [
    receiptRow("Subtotal", formatBrl(sale.subtotal_cents)),
    receiptRow("Desconto", `-${formatBrl(sale.discount_cents)}`),
    total,
  ]
}

function paymentRows(sale: Sale): ReceiptRow[] {
  if (sale.payments.length === 0)
    return [receiptRow("Nada a receber: o desconto cobriu a venda toda.", "")]
  return sale.payments.map((payment) => paymentRow(payment, sale.fiado ?? null))
}

/** A credit card with its installments ("em 3x"); an InfinitePay charge's codes never print. */
function paymentRow(
  payment: SalePaymentView,
  fiado: FiadoView | null
): ReceiptRow {
  const count = fiado?.installments.length ?? 0
  const note =
    payment.method === "fiado" && count > 0
      ? `em ${count} ${count === 1 ? "parcela" : "parcelas"}`
      : null
  return receiptRow(
    cardWords(payment.method, payment.card_installments),
    formatBrl(payment.amount_cents),
    { note }
  )
}

/** Each installment (due date, amount, state), what was paid and what is left. */
function fiadoSections(fiado: FiadoView | null): ReceiptSection[] {
  if (!fiado) return []
  const count = fiado.installments.length
  const installments = fiado.installments.map((installment) =>
    receiptRow(
      installmentName(installment.number, count),
      formatBrl(installment.amount_cents),
      {
        note: `vencimento ${formatDay(installment.due_on)} · ${installmentStateWords(installment)}`,
      }
    )
  )
  const paid =
    fiado.paid_cents > 0
      ? [receiptRow("Já pago do fiado", formatBrl(fiado.paid_cents))]
      : []
  const left = receiptRow("Falta pagar", formatBrl(fiado.open_cents), {
    strong: true,
  })
  return [
    { kind: "rows", heading: "Parcelas do fiado", rows: installments },
    { kind: "rows", heading: null, rows: [...paid, left] },
  ]
}
