import { defaultFirstDue } from "./installment-plan"
import {
  DEFAULT_METHOD,
  MAX_PAYMENT_ROWS,
  OFFERED_METHODS,
  paymentMethodLabel,
  type OfferedMethod,
  type PaymentMethod,
} from "./payment-methods"
import {
  fixedCharge,
  isChosen,
  UNCHOSEN_ROW,
  type FiadoTerms,
  type PaymentRow,
} from "./sale-money"

// Editing a money list (a sale's payments, a cancellation's refunds): one
// row covers the whole amount; "Dividir pagamento" turns it into rows with
// their own amounts. Only a sale's payments may have a fiado row (one).

/**
 * "Dividir pagamento" / "Outra forma": one more payment, whose method she
 * still has to choose.
 *
 * @example addRow([{ method: "pix", amount: "" }]) // [pix "", unchosen ""]
 */
export function addRow(rows: readonly PaymentRow[]): PaymentRow[] {
  return withRow(rows, UNCHOSEN_ROW)
}

/**
 * "Dividir devolução": one more refund, on the next method not used yet
 * (the first ones say how the money came in, so there is no question).
 *
 * @example addRefundRow([{ method: "pix", amount: "" }]) // [pix "", cash ""]
 */
export function addRefundRow(rows: readonly PaymentRow[]): PaymentRow[] {
  const used = new Set<PaymentMethod | null>(rows.map((row) => row.method))
  const next: OfferedMethod =
    OFFERED_METHODS.find((method) => !used.has(method.value))?.value ??
    DEFAULT_METHOD
  return withRow(rows, { method: next, amount: "" })
}

/**
 * `rows` and `row`, up to the limit. A first split also clears the first
 * row's amount, so both show what's missing instead of one covering it all
 * (a row charged in InfinitePay keeps its own).
 */
function withRow(rows: readonly PaymentRow[], row: PaymentRow): PaymentRow[] {
  if (rows.length >= MAX_PAYMENT_ROWS) return [...rows]
  const kept =
    rows.length === 1
      ? rows.map((each) => (fixedCharge(each) ? each : { ...each, amount: "" }))
      : rows
  return [...kept, row]
}

/** Removes a row; the last one left covers the whole amount again. */
export function removeRow(
  rows: readonly PaymentRow[],
  index: number
): PaymentRow[] {
  if (rows.length <= 1) return [...rows]
  return rows.filter((_, at) => at !== index)
}

/** Changes one row's typed amount (`changeMethod` changes its method). */
export function changeRow(
  rows: readonly PaymentRow[],
  index: number,
  { amount }: { amount: string }
): PaymentRow[] {
  return rows.map((row, at) => (at === index ? { ...row, amount } : row))
}

/**
 * Chooses (or changes) one row's method. Becoming fiado starts its terms at one
 * installment due the same day next month (`today` is the sale's day);
 * leaving fiado drops them; a fiado row keeps its own.
 *
 * @example changeMethod([UNCHOSEN_ROW], 0, "fiado", "2027-01-31") // [fiado, 1 × 2027-02-28]
 */
export function changeMethod(
  rows: readonly PaymentRow[],
  index: number,
  method: PaymentMethod,
  today: string
): PaymentRow[] {
  return rows.map((row, at) => {
    if (at !== index) return row
    if (method !== "fiado") return { method, amount: row.amount }
    const installments: FiadoTerms =
      row.method === "fiado"
        ? row.installments
        : { count: 1, firstDueOn: defaultFirstDue(today) }
    return { method, amount: row.amount, installments }
  })
}

/** Changes in how many installments a credit card row was made. */
export function changeCardInstallments(
  rows: readonly PaymentRow[],
  index: number,
  cardInstallments: number
): PaymentRow[] {
  return rows.map((row, at) =>
    at === index && row.method === "credit_card"
      ? { ...row, cardInstallments }
      : row
  )
}

/** Whether a card row was charged on another card machine, as she says. */
export function changeMachine(
  rows: readonly PaymentRow[],
  index: number,
  otherMachine: boolean
): PaymentRow[] {
  return rows.map((row, at) =>
    at === index && isChosen(row) && row.method !== "fiado"
      ? { ...row, otherMachine }
      : row
  )
}

/** Changes the fiado row's terms (other rows have none). */
export function changeTerms(
  rows: readonly PaymentRow[],
  index: number,
  change: Partial<FiadoTerms>
): PaymentRow[] {
  return rows.map((row, at) =>
    at === index && row.method === "fiado"
      ? { ...row, installments: { ...row.installments, ...change } }
      : row
  )
}

/**
 * The methods row `index` can pick: money now always; fiado only when the
 * list takes it (`withFiado`, a sale's payments) and no other row is fiado.
 *
 * @example rowMethods([{ method: "fiado", … }, { method: "pix", … }], 1, true) // no fiado
 */
export function rowMethods(
  rows: readonly PaymentRow[],
  index: number,
  withFiado: boolean
): { value: PaymentMethod; label: string }[] {
  const options: { value: PaymentMethod; label: string }[] = [
    ...OFFERED_METHODS,
  ]
  const fiadoElsewhere = rows.some(
    (row, at) => at !== index && row.method === "fiado"
  )
  if (withFiado && !fiadoElsewhere)
    options.push({ value: "fiado", label: paymentMethodLabel("fiado") })
  return options
}
