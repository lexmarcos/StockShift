import type { DiscountRequest, MoneyRowRequest } from "@/types/api"
import { formatBrl, parseBrlToCents } from "@/utils/money"

import type { RowCharge } from "./charge-state"
import type { OfferedMethod } from "./payment-methods"

// A sale's money as the screen shows it before sending: the subtotal from
// the scanned prices, the discount (R$ or %), the total, and the payments
// (or a cancellation's refunds) that must add up to it. Integer cents and
// basis points only: the server computes the same numbers (sales-domain
// `SaleTotals`), and a float here would show a total the API then refuses.

export type DiscountKind = "cents" | "percent"

/** The discount as typed: "5,00" in reais, or "10" / "12,5" percent. */
export type DiscountInput = { kind: DiscountKind; text: string }

/** 100 %, in hundredths of a percent (the API's `MAX_PERCENT_BASIS_POINTS`). */
const FULL_PERCENT = 10_000

/**
 * Typed percent → basis points (12,5 % = 1250): 0..100, at most two
 * decimals, comma or dot, an optional "%". `null` when blank, `undefined`
 * when the API would refuse it.
 *
 * @example percentBasisPoints("12,5") // 1250
 * @example percentBasisPoints("100,01") // undefined
 */
export function percentBasisPoints(text: string): number | null | undefined {
  const value = text.replace(/%\s*$/, "").trim()
  if (value === "") return null
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(value)
  if (!match) return undefined
  const points =
    Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"))
  return points <= FULL_PERCENT ? points : undefined
}

/**
 * `basisPoints` of `cents`, rounded half up to the cent, like the API
 * (`(subtotal × bp + 5000) / 10000`): 10 % of 5 cents is 1, of 4 cents 0.
 *
 * @example percentOf(15_995, 1000) // 1600
 */
export function percentOf(cents: number, basisPoints: number): number {
  return Math.floor((cents * basisPoints + FULL_PERCENT / 2) / FULL_PERCENT)
}

export type DiscountResolution =
  | { ok: true; cents: number; request: DiscountRequest | null }
  | { ok: false; message: string }

const PERCENT_RULE =
  "Desconto em % vai de 0 a 100, com até 2 casas, como 10 ou 12,5."

/**
 * What the discount takes off `subtotalCents`, and what to send (`null` =
 * no discount), or why it can't be sent.
 *
 * @example resolveDiscount({ kind: "percent", text: "10" }, 15_995) // { ok: true, cents: 1600, request: { percent: 10 } }
 */
export function resolveDiscount(
  input: DiscountInput,
  subtotalCents: number
): DiscountResolution {
  const resolved =
    input.kind === "percent"
      ? percentDiscount(input.text, subtotalCents)
      : centsDiscount(input.text)
  if (!resolved.ok || resolved.cents <= subtotalCents) return resolved
  return {
    ok: false,
    message: `O desconto passa do subtotal (${formatBrl(subtotalCents)}). Diminua o desconto.`,
  }
}

function centsDiscount(text: string): DiscountResolution {
  if (text.trim() === "") return { ok: true, cents: 0, request: null }
  const parsed = parseBrlToCents(text)
  if (!parsed.ok)
    return { ok: false, message: "Desconto inválido. Use números, como 5,00." }
  const request = parsed.cents > 0 ? { cents: parsed.cents } : null
  return { ok: true, cents: parsed.cents, request }
}

function percentDiscount(
  text: string,
  subtotalCents: number
): DiscountResolution {
  const points = percentBasisPoints(text)
  if (points === undefined) return { ok: false, message: PERCENT_RULE }
  if (points === null || points === 0)
    return { ok: true, cents: 0, request: null }
  return {
    ok: true,
    cents: percentOf(subtotalCents, points),
    request: { percent: points / 100 },
  }
}

/** How a fiado row is split: 1..12 monthly installments from a first due date. */
export type FiadoTerms = { count: number; firstDueOn: string }

/**
 * A sale's payment nobody chose the method of yet: how each one starts.
 * No request can be built from it (`rowRequest` doesn't take it).
 */
export type UnchosenRow = { method: null; amount: string }

/**
 * A payment (or refund) with its method: money now (cash, Pix, cards), or fiado
 * with its installments (a sale's payments only, at most one row). A
 * sale's card row may hold the charge made for it in InfinitePay's app; a
 * credit row without one, its installments (absent = 1, also in drafts
 * saved before the question). `otherMachine`: she said this card was
 * charged on another card machine, so InfinitePay isn't asked for it.
 */
export type ChosenRow =
  | {
      method: OfferedMethod
      amount: string
      charge?: RowCharge
      cardInstallments?: number
      otherMachine?: boolean
    }
  | { method: "fiado"; amount: string; installments: FiadoTerms }

/** One payment (or refund) as typed. */
export type PaymentRow = UnchosenRow | ChosenRow

/** A sale's payment as it starts: no method until she picks one. */
export const UNCHOSEN_ROW: UnchosenRow = { method: null, amount: "" }

/** Whether the row's method was picked; only such a row can be sent. */
export function isChosen(row: PaymentRow): row is ChosenRow {
  return row.method !== null
}

/** The charge on a row, whatever became of it. */
export function rowCharge(row: PaymentRow | undefined): RowCharge | null {
  if (!row || !isChosen(row) || row.method === "fiado") return null
  return row.charge ?? null
}

/**
 * The installments she chose for a credit card row not charged in
 * InfinitePay's app (yet); null on any other row (a charge has its own).
 *
 * @example cardInstallmentsOf({ method: "credit_card", amount: "" }) // 1
 */
export function cardInstallmentsOf(row: PaymentRow | undefined): number | null {
  if (row?.method !== "credit_card" || rowCharge(row)) return null
  return row.cardInstallments ?? 1
}

/**
 * The charge that fixes a row: waiting for her answer, or approved. The
 * row is then worth exactly what was charged, whatever the total does.
 *
 * @example fixedCharge({ method: "pix", amount: "" }) // null
 */
export function fixedCharge(row: PaymentRow | undefined): RowCharge | null {
  const charge = rowCharge(row)
  return charge?.status === "open" || charge?.status === "approved"
    ? charge
    : null
}

/** The row's request: fiado carries its terms, an InfinitePay row its charge. */
function rowRequest(row: ChosenRow, cents: number): MoneyRowRequest {
  if (row.method !== "fiado") {
    const request = { method: row.method, amount_cents: cents }
    const chargeId = fixedCharge(row)?.id
    return chargeId ? { ...request, charge_id: chargeId } : request
  }
  return {
    method: "fiado",
    amount_cents: cents,
    installments: {
      count: row.installments.count,
      first_due_on: row.installments.firstDueOn,
    },
  }
}

export type RowsSettlement =
  | { ok: true; rows: MoneyRowRequest[] }
  | { ok: false; message: string }

/**
 * Whether one row covers the whole amount by itself: the only row, unless
 * InfinitePay charged it (then it is worth what was charged, no more).
 */
function coversAll(rows: readonly PaymentRow[]): boolean {
  return rows.length === 1 && fixedCharge(rows[0]) === null
}

/**
 * What row `index` pays: the whole target when it's the only row, else
 * what was typed in it (or charged on it).
 *
 * @example rowAmountCents([{ method: "fiado", amount: "", installments }], 0, 10_000) // 10000
 */
export function rowAmountCents(
  rows: readonly PaymentRow[],
  index: number,
  targetCents: number
): number {
  const row = rows[index]
  if (!row) return 0
  return coversAll(rows) ? targetCents : rowCents(row)
}

/** The words of one money list: a sale's payments or a cancellation's refunds. */
export type RowsWords = {
  /** "Falta R$ 10,00 para completar o total." */
  short: (missing: string) => string
  /** "Os pagamentos passam do total em R$ 5,00." */
  over: (extra: string) => string
  /** A row without a valid amount. */
  blank: string
  /** A row without a method. */
  unchosen: string
}

/** The cents charged on a row, else typed in it; 0 when blank or not a number. */
export function rowCents(row: PaymentRow): number {
  const charge = fixedCharge(row)
  if (charge) return charge.amountCents
  const parsed = parseBrlToCents(row.amount)
  return parsed.ok ? parsed.cents : 0
}

/** What the rows add up to, ignoring amounts that don't parse. */
export function rowsCents(rows: readonly PaymentRow[]): number {
  return rows.reduce((sum, row) => sum + rowCents(row), 0)
}

/**
 * The rows to send for `targetCents` (a sale's total, or what a
 * cancellation gives back). One row covers the target whatever its typed
 * amount; several must each be > 0 and add up to it exactly; a target of 0
 * sends none. A charged row never stretches or vanishes: what InfinitePay
 * took must be part of the sum, even when it is the only row or the target
 * is 0. With something to pay, every row needs its method first.
 *
 * @example settleRows([{ method: "pix", amount: "" }], 15_990, words) // { ok: true, rows: [{ method: "pix", amount_cents: 15990 }] }
 */
export function settleRows(
  rows: readonly PaymentRow[],
  targetCents: number,
  words: RowsWords
): RowsSettlement {
  const charged = rows.some((row) => fixedCharge(row) !== null)
  if (targetCents === 0 && !charged) return { ok: true, rows: [] }
  if (!rows.every(isChosen)) return { ok: false, message: words.unchosen }
  const [only] = rows
  if (only && coversAll(rows))
    return { ok: true, rows: [rowRequest(only, targetCents)] }
  if (rows.some((row) => rowCents(row) <= 0))
    return { ok: false, message: words.blank }
  const paid = rowsCents(rows)
  if (paid < targetCents)
    return { ok: false, message: words.short(formatBrl(targetCents - paid)) }
  if (paid > targetCents)
    return { ok: false, message: words.over(formatBrl(paid - targetCents)) }
  return {
    ok: true,
    rows: rows.map((row) => rowRequest(row, rowCents(row))),
  }
}

export const PAYMENT_WORDS: RowsWords = {
  short: (missing) => `Falta ${missing} para completar o total.`,
  over: (extra) =>
    `Os pagamentos passam do total em ${extra}. Corrija um valor.`,
  blank: "Informe o valor de cada forma de pagamento.",
  unchosen: "Escolha a forma de pagamento.",
}

export const REFUND_WORDS: RowsWords = {
  short: (missing) => `Falta devolver ${missing}.`,
  over: (extra) =>
    `A devolução passa do que foi recebido em ${extra}. Corrija um valor.`,
  blank: "Informe o valor devolvido em cada forma.",
  unchosen: "Escolha a forma de cada devolução.",
}
