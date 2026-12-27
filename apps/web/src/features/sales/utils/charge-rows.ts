import type { CardCharge } from "@/types/api"
import { formatAmount } from "@/utils/money"

import { cardMethodOf, rowStatusOf, type RowCharge } from "./charge-state"
import { DEFAULT_METHOD, MAX_PAYMENT_ROWS } from "./payment-methods"
import { fixedCharge, rowCharge, type PaymentRow } from "./sale-money"

// Editing a sale's payment rows around a charge made in InfinitePay's app:
// its row is fixed from the moment it starts until it is dead or taken off.

/** A row with nothing typed, as a new sale starts. */
const FRESH_ROW: PaymentRow = { method: DEFAULT_METHOD, amount: "" }

/**
 * The row whose charge she hasn't answered yet (at most one), or -1. While
 * there is one, the sale is locked.
 *
 * @example unansweredIndex(draft.payments) // -1
 */
export function unansweredIndex(rows: readonly PaymentRow[]): number {
  return rows.findIndex((row) => rowCharge(row)?.status === "open")
}

/** The row holding the charge made with `key`, or -1. */
export function chargeIndex(rows: readonly PaymentRow[], key: string): number {
  return rows.findIndex((row) => rowCharge(row)?.key === key)
}

/** What InfinitePay already took for this sale, in cents. */
export function approvedCents(rows: readonly PaymentRow[]): number {
  return rows.reduce((sum, row) => {
    const charge = rowCharge(row)
    return charge?.status === "approved" ? sum + charge.amountCents : sum
  }, 0)
}

function replaceRow(
  rows: readonly PaymentRow[],
  index: number,
  row: PaymentRow
): PaymentRow[] {
  return rows.map((each, at) => (at === index ? row : each))
}

/**
 * Card row `index` starts being charged with `key`: saved before the
 * request goes out.
 *
 * @example startCharge(rows, 0, { key, amountCents: 10_000, installments: 3 })
 */
export function startCharge(
  rows: readonly PaymentRow[],
  index: number,
  terms: Pick<RowCharge, "key" | "amountCents" | "installments">
): PaymentRow[] {
  const row = rows[index]
  if (!row || row.method === "fiado") return [...rows]
  return replaceRow(rows, index, {
    method: row.method,
    amount: formatAmount(terms.amountCents),
    charge: {
      ...terms,
      id: null,
      orderRef: null,
      opened: false,
      status: "open",
      saleId: null,
    },
  })
}

/** Changes the charge made with `key`, wherever its row is now. */
export function changeCharge(
  rows: readonly PaymentRow[],
  key: string,
  change: Partial<RowCharge>
): PaymentRow[] {
  return rows.map((row) => {
    const charge = rowCharge(row)
    return charge?.key === key && row.method !== "fiado"
      ? { ...row, charge: { ...charge, ...change } }
      : row
  })
}

/**
 * The row of the charge made with `key` as the API has it now: its method,
 * amount, installments and status, never what its codes might suggest.
 *
 * @example settleCharge(rows, key, await getCardCharge(id))
 */
export function settleCharge(
  rows: readonly PaymentRow[],
  key: string,
  charge: CardCharge
): PaymentRow[] {
  return rows.map((row) => {
    const held = rowCharge(row)
    if (held?.key !== key) return row
    const opened = held.opened || charge.status !== "open"
    return chargedRow(charge, { key, opened })
  })
}

function chargedRow(
  charge: CardCharge,
  { key, opened }: { key: string; opened: boolean }
): PaymentRow {
  return {
    method: cardMethodOf(charge),
    amount: formatAmount(charge.amount_cents),
    charge: {
      key,
      amountCents: charge.amount_cents,
      installments: charge.installments,
      id: charge.id,
      orderRef: charge.order_ref,
      opened,
      status: rowStatusOf(charge),
      saleId: charge.sale_id ?? null,
    },
  }
}

/**
 * Row `index` without its charge: the same method and installments, to be
 * charged again or paid another way (the only row covers the whole total
 * again).
 *
 * @example forgetCharge([{ method: "credit_card", amount: "100,00", charge }], 0) // [{ method: "credit_card", amount: "", cardInstallments: 3 }]
 */
export function forgetCharge(
  rows: readonly PaymentRow[],
  index: number
): PaymentRow[] {
  const row = rows[index]
  const charge = rowCharge(row)
  if (!row || charge === null || row.method === "fiado") return [...rows]
  const amount = rows.length === 1 ? "" : row.amount
  return replaceRow(rows, index, {
    method: row.method,
    amount,
    ...(row.method === "credit_card" && {
      cardInstallments: charge.installments,
    }),
  })
}

/** Takes the charge's whole row off the sale; the last one leaves a fresh row. */
export function releaseCharge(
  rows: readonly PaymentRow[],
  key: string
): PaymentRow[] {
  const left = rows.filter((row) => rowCharge(row)?.key !== key)
  return left.length > 0 ? left : [FRESH_ROW]
}

/**
 * The rows with an approved charge of no sale joined ("Usar numa venda"),
 * or null when they are at the limit. It takes the place of a row nobody
 * filled in; a fiado row keeps its terms beside it.
 *
 * @example addCharge([{ method: "pix", amount: "" }], charge) // [the charge's row]
 */
export function addCharge(
  rows: readonly PaymentRow[],
  charge: CardCharge
): PaymentRow[] | null {
  const row = chargedRow(charge, { key: charge.id, opened: true })
  const [only] = rows
  const blank =
    rows.length === 1 && only?.method !== "fiado" && fixedCharge(only) === null
  if (blank) return [row]
  if (rows.length >= MAX_PAYMENT_ROWS) return null
  return [...rows, row]
}
