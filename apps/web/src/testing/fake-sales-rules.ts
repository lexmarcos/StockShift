// The sales API's input rules as FakeSalesApi applies them, with its exact
// English details (apps/api/crates/sales/domain: lib.rs SalesRuleError,
// customer.rs, money.rs, payment.rs; fiado's own in
// `fake-sales-fiado-rules.ts`). Written apart from the app's
// `features/sales/utils` (phone, percent), so a bug there can't hide
// behind the same bug here.

import { z } from "zod"

import {
  firstDueProblem,
  termsProblem,
  type FakeTerms,
} from "@/testing/fake-sales-fiado-rules"

const PAYMENT_METHODS = ["cash", "pix", "debit_card", "credit_card", "fiado"]
const PAYMENT_EXPECTED = "cash, pix, debit_card, credit_card or fiado"
const REFUND_EXPECTED = "cash, pix, debit_card or credit_card"
const MAX_ROWS = 10

export type MoneyRow = {
  method: string
  amount_cents: number
  installments?: FakeTerms | null
  charge_id?: string | null
  card_installments?: number | null
  /** The payment link that made the sale (never in a request). */
  payment_link_id?: string
}

/** Rust's `{:?}` of a string, close enough: JSON quoting. */
function debugQuoted(raw: string): string {
  return JSON.stringify(raw)
}

/**
 * The API's `Phone::parse_optional`: digits only (area code + number), or
 * null when blank, or the 422 detail.
 *
 * @example phoneOf("+55 (84) 99876-5432") // { digits: "84998765432" }
 */
export function phoneOf(
  raw: string | null | undefined
): { digits: string | null } | { problem: string } {
  if (raw == null || raw.trim() === "") return { digits: null }
  const refused = {
    problem: `phone ${debugQuoted(raw)} is invalid: expected a Brazilian number, area code + 8 digits (landline starting 2-5) or 9 digits (mobile starting with 9), optionally with +55`,
  }
  if (/[^0-9 ()\-.+]/.test(raw)) return refused
  let digits = raw.replace(/[^0-9]/g, "")
  if (digits.startsWith("55") && [12, 13].includes(digits.length))
    digits = digits.slice(2)
  if (digits.startsWith("0") && [11, 12].includes(digits.length))
    digits = digits.slice(1)
  const area = /^[1-9][1-9]/.test(digits)
  const mobile = digits.charAt(2) === "9" && digits.length === 11
  const landline = "2345".includes(digits.charAt(2)) && digits.length === 10
  return area && (mobile || landline) ? { digits } : refused
}

/** The API's search for a phone fragment: digits and `()-.+ `, at least 2 digits. */
export function phoneFragment(search: string): string | null {
  if (/[^0-9 ()\-.+]/.test(search)) return null
  const digits = search.replace(/[^0-9]/g, "")
  return digits.length >= 2 ? digits : null
}

/** `parse_rows`: the count, then each row in order (`parse_row`). */
function parseRows(
  field: "payments" | "refunds",
  rows: readonly MoneyRow[],
  expected: string
): string | null {
  if (rows.length > MAX_ROWS)
    return `${field} must have at most ${MAX_ROWS} entries, got ${rows.length}`
  for (const [index, row] of rows.entries()) {
    const invalid = rowProblem(field, index, row, expected)
    if (invalid) return invalid
  }
  return null
}

/** Method, amount, the terms (required on fiado, refused elsewhere), then the charge (cards only) and the card installments. */
function rowProblem(
  field: "payments" | "refunds",
  index: number,
  row: MoneyRow,
  expected: string
): string | null {
  if (!PAYMENT_METHODS.includes(row.method))
    return `${field}[${index}].method ${debugQuoted(row.method)} is unknown, expected ${expected}`
  if (row.amount_cents <= 0)
    return `${field}[${index}].amount_cents must be > 0, got ${row.amount_cents}`
  const terms = row.installments ?? null
  // The API says "payments" here whatever the list (`FiadoTerms`).
  if (row.method === "fiado" && terms === null)
    return `payments[${index}].installments is required for fiado: {count, first_due_on}`
  if (row.method !== "fiado" && terms !== null)
    return `${field}[${index}].installments only goes with method fiado`
  const invalid =
    terms === null ? null : termsProblem(index, row.amount_cents, terms)
  if (invalid) return invalid
  const card = row.method === "debit_card" || row.method === "credit_card"
  if (row.charge_id != null && !card) return chargeOnOtherRow(field, index)
  const place = `${field}[${index}].`
  return field === "refunds" && row.card_installments != null
    ? strayCardInstallments(place)
    : field === "refunds"
      ? null
      : cardInstallmentsProblem(place, row)
}

function strayCardInstallments(place: string): string {
  return `${place}card_installments only goes with a credit_card payment without charge_id`
}

/** The API's `CardInstallments::of_payment`: credit without a charge says 1..12, nothing else does. */
export function cardInstallmentsProblem(
  place: string,
  row: Pick<MoneyRow, "method" | "charge_id" | "card_installments">
): string | null {
  const count = row.card_installments ?? null
  if (row.method !== "credit_card" || row.charge_id != null)
    return count === null ? null : strayCardInstallments(place)
  if (count === null)
    return `${place}card_installments is required for a credit_card payment made on another card machine: 1..12 (1 = paid at once)`
  return Number.isInteger(count) && count >= 1 && count <= 12
    ? null
    : `${place}card_installments must be 1..12, got ${count}`
}

function chargeOnOtherRow(field: string, index: number): string {
  return `${field}[${index}].charge_id only goes with a debit_card or credit_card payment`
}

/** The API's `parse_payments`: the rows, at most one fiado row, each charge once. */
export function paymentsProblem(rows: readonly MoneyRow[]): string | null {
  const invalid = parseRows("payments", rows, PAYMENT_EXPECTED)
  if (invalid) return invalid
  const fiado = rows.filter((row) => row.method === "fiado").length
  if (fiado > 1)
    return `payments has ${fiado} fiado rows; put the whole fiado amount in one`
  const charges = rows.map((row) => row.charge_id ?? null)
  const again = charges.findIndex(
    (id, index) => id !== null && charges.indexOf(id) !== index
  )
  return again === -1
    ? null
    : `payments[${again}].charge_id ${charges[again] ?? ""} is already on another row`
}

/** The API's `parse_refunds`: like payments, no charge, then fiado is an unknown method. */
export function refundsProblem(rows: readonly MoneyRow[]): string | null {
  const invalid = parseRows("refunds", rows, REFUND_EXPECTED)
  if (invalid) return invalid
  const charged = rows.findIndex((row) => row.charge_id != null)
  if (charged !== -1) return chargeOnOtherRow("refunds", charged)
  const fiado = rows.findIndex((row) => row.method === "fiado")
  if (fiado === -1) return null
  return `refunds[${fiado}].method "fiado" is unknown, expected ${REFUND_EXPECTED}`
}

/** The request's `discount`: one of the two, or none. */
export const discountBody = z
  .union([
    z.strictObject({ cents: z.number() }),
    z.strictObject({ percent: z.number() }),
  ])
  .nullable()
  .optional()

const rowSchema = z.strictObject({
  method: z.string(),
  amount_cents: z.number(),
  installments: z
    .strictObject({ count: z.number(), first_due_on: z.string() })
    .nullable()
    .optional(),
  charge_id: z.string().nullable().optional(),
  card_installments: z.number().nullable().optional(),
})
/** `POST /sales`. */
export const createSaleBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  unit_codes: z.array(z.string()),
  customer_id: z.string().nullable().optional(),
  discount: discountBody,
  payments: z.array(rowSchema),
  note: z.string().nullable().optional(),
  sold_on: z.string().nullable().optional(),
})
/** `POST /sales/{id}/cancel`. */
export const cancelSaleBody = z.strictObject({
  refunds: z.array(rowSchema),
  reason: z.string().nullable().optional(),
})

export type FakeDiscount =
  | { kind: "none" }
  | { kind: "cents"; cents: number }
  | { kind: "percent"; basisPoints: number }

/**
 * The API's `Discount` from the request: `{cents}` or `{percent}`, or the
 * 422 detail.
 */
export function discountOf(
  raw: { cents: number } | { percent: number } | null | undefined
): FakeDiscount | { problem: string } {
  if (raw == null) return { kind: "none" }
  if ("cents" in raw) {
    if (raw.cents < 0)
      return { problem: `discount.cents must be >= 0, got ${raw.cents}` }
    return { kind: "cents", cents: raw.cents }
  }
  const scaled = raw.percent * 100
  const rounded = Math.round(scaled)
  const valid =
    Number.isFinite(raw.percent) &&
    raw.percent >= 0 &&
    raw.percent <= 100 &&
    Math.abs(scaled - rounded) <= 1e-6
  if (!valid)
    return {
      problem: `discount.percent must be between 0 and 100 with at most 2 decimals, got ${raw.percent}`,
    }
  return { kind: "percent", basisPoints: rounded }
}

/** The discount's cents on `subtotal` (percent rounds half up), before the "over the subtotal" check. */
export function discountCents(
  discount: FakeDiscount,
  subtotal: number
): number {
  if (discount.kind === "none") return 0
  if (discount.kind === "cents") return discount.cents
  return Math.floor((subtotal * discount.basisPoints + 5000) / 10_000)
}

/** `check_fiado`: a customer, then the first due date's range on the sale's day. */
export function fiadoRefusal(
  payments: readonly MoneyRow[],
  customerId: string | null,
  today: string
): string | null {
  const terms = payments.find((p) => p.method === "fiado")?.installments
  if (!terms) return null
  if (customerId === null) return "fiado needs a customer: set customer_id"
  return firstDueProblem(terms.first_due_on, today)
}
