import {
  DEFAULT_METHOD,
  MAX_PAYMENT_ROWS,
  OFFERED_METHODS,
  type OfferedMethod,
} from "./payment-methods"
import type { PaymentRow } from "./sale-money"

// Editing a money list (a sale's payments, a cancellation's refunds): one
// row covers the whole amount; "Dividir pagamento" turns it into rows with
// their own amounts.

/**
 * "Dividir pagamento" / "Adicionar forma de pagamento": a new row with the
 * next method not used yet. A first split also clears the first row's
 * amount, so both show what's missing instead of one covering it all.
 *
 * @example addRow([{ method: "pix", amount: "" }]) // [pix "", cash ""]
 */
export function addRow(rows: readonly PaymentRow[]): PaymentRow[] {
  if (rows.length >= MAX_PAYMENT_ROWS) return [...rows]
  const used = new Set(rows.map((row) => row.method))
  const next: OfferedMethod =
    OFFERED_METHODS.find((method) => !used.has(method.value))?.value ??
    DEFAULT_METHOD
  const kept =
    rows.length === 1 ? rows.map((row) => ({ ...row, amount: "" })) : rows
  return [...kept, { method: next, amount: "" }]
}

/** Removes a row; the last one left covers the whole amount again. */
export function removeRow(
  rows: readonly PaymentRow[],
  index: number
): PaymentRow[] {
  if (rows.length <= 1) return [...rows]
  return rows.filter((_, at) => at !== index)
}

/** Changes one row. */
export function changeRow(
  rows: readonly PaymentRow[],
  index: number,
  change: Partial<PaymentRow>
): PaymentRow[] {
  return rows.map((row, at) => (at === index ? { ...row, ...change } : row))
}
