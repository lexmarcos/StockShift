import { z } from "zod"

import type { PaymentMethodView } from "@/types/api"

// Fiado's rules as FakeSalesApi applies them, with the API's exact English
// details (apps/api/crates/sales/domain: installments.rs, payment.rs,
// allocation.rs; migration 0024). Written apart from the app's
// `features/sales/utils/installment-plan.ts` (a month table and a leap
// rule here, Date.UTC there), so a bug in one can't hide behind the same
// bug in the other.

/** How a customer pays towards their fiado. */
export const RECEIVED_METHODS: readonly PaymentMethodView[] = [
  "cash",
  "pix",
  "debit_card",
  "credit_card",
]

/** `POST /customers/{id}/payments`. */
export const receiveBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  method: z.string(),
  amount_cents: z.number(),
  card_installments: z.number().nullable().optional(),
  note: z.string().nullable().optional(),
  received_on: z.string().nullable().optional(),
})

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysIn(year: number, month: number): number {
  if (month === 2 && isLeap(year)) return 29
  return DAYS_IN_MONTH[month - 1] ?? 0
}

function digits(part: string, size: number): boolean {
  return part.length === size && /^[0-9]+$/.test(part)
}

/** `kernel::calendar_date::parse`: 4-2-2 digits and a day the month has. */
export function parseDay(
  raw: string
): { y: number; m: number; d: number } | null {
  const parts = raw.split("-")
  if (parts.length !== 3) return null
  const [y = "", m = "", d = ""] = parts
  if (!digits(y, 4) || !digits(m, 2) || !digits(d, 2)) return null
  const day = { y: Number(y), m: Number(m), d: Number(d) }
  if (day.m < 1 || day.m > 12 || day.d < 1 || day.d > daysIn(day.y, day.m))
    return null
  return day
}

function format(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

/** `sales_domain::months_after` (PostgreSQL's `date + interval 'n months'`). */
export function addMonths(first: string, months: number): string {
  const day = parseDay(first)
  if (!day) throw new Error(`FakeSalesApi: bad date ${first}`)
  let y = day.y
  let m = day.m + months
  while (m > 12) {
    m -= 12
    y += 1
  }
  return format(y, m, Math.min(day.d, daysIn(y, m)))
}

/** `sales_domain::plan`: equal cents, the leftover on the last. */
export function planOf(
  amount: number,
  count: number,
  first: string
): Array<{ number: number; dueOn: string; amount: number }> {
  const plan = []
  let left = amount
  for (let n = 1; n <= count; n += 1) {
    const cents = n === count ? left : Math.trunc(amount / count)
    left -= cents
    plan.push({ number: n, dueOn: addMonths(first, n - 1), amount: cents })
  }
  return plan
}

function toUtc(iso: string): number {
  const day = parseDay(iso)
  if (!day) throw new Error(`FakeSalesApi: bad date ${iso}`)
  return Date.UTC(day.y, day.m - 1, day.d)
}

/** `days_late`: whole days from the due date to today, never negative. */
export function lateDays(dueOn: string, today: string): number {
  return Math.max(0, Math.round((toUtc(today) - toUtc(dueOn)) / 86_400_000))
}

export type FakeTerms = { count: number; first_due_on: string }

/**
 * `InstallmentTerms::parse` + `plan`'s size check for row `index` of
 * `amount` cents, or the 422 detail.
 */
export function termsProblem(
  index: number,
  amount: number,
  terms: FakeTerms
): string | null {
  if (!Number.isInteger(terms.count) || terms.count < 1 || terms.count > 12)
    return `payments[${index}].installments.count must be 1..12, got ${terms.count}`
  if (parseDay(terms.first_due_on) === null)
    return `payments[${index}].installments.first_due_on ${JSON.stringify(terms.first_due_on)} is not a date in YYYY-MM-DD form`
  if (amount < terms.count)
    return `fiado of ${amount} cents can't be split into ${terms.count} installments of at least 1 cent`
  return null
}

/** `check_first_due`: from the sale's date to 12 months later. */
export function firstDueProblem(first: string, today: string): string | null {
  const latest = addMonths(today, 12)
  if (first >= today && first <= latest) return null
  return `the first installment is due on ${first}; it must be between ${today} (the sale's date) and ${latest}`
}

/** What makes two customer payments the same request, besides the day. */
export function paymentFacts(payment: {
  customerId: string
  storeId: string
  method: string
  amount: number
  cardInstallments: number | null
  note: string | null
}): unknown[] {
  return [
    payment.customerId,
    payment.storeId,
    payment.method,
    payment.amount,
    payment.cardInstallments,
    payment.note,
  ]
}
