import { formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"

// Fiado: the part of a sale paid later, in 1..12 monthly installments. The
// API (sales-domain `installments.rs`, migration 0024) writes the
// installments; this computes the same plan so the screen can show it
// before the sale is made:
// - installment n is due `first + (n − 1) months`, on the same day, or the
//   month's last day when that month is shorter, always counted from the
//   first date (Jan 31 → Feb 28/29 → Mar 31);
// - amounts are equal, the leftover cents on the last (100 in 3 = 33, 33, 34);
// - the first due date is between the sale's date and 12 months later.
// Dates are calendar days (`YYYY-MM-DD`), counted without time zones.

/** At most this many installments (the API's `MAX_INSTALLMENTS`). */
export const MAX_INSTALLMENTS = 12

/** The first installment is due at most this many months after the sale. */
const MAX_FIRST_DUE_MONTHS = 12

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

type CalendarDay = { year: number; month: number; day: number }

/**
 * `YYYY-MM-DD` → its parts, or null when it isn't a real day (the API's
 * `calendar_date::parse`: exactly 4-2-2 digits, a day the month has).
 *
 * @example calendarDay("2027-02-30") // null
 */
function calendarDay(iso: string): CalendarDay | null {
  const match = ISO_DATE.exec(iso)
  if (!match) return null
  const [year, month, day] = [match[1], match[2], match[3]].map(Number)
  if (year === undefined || month === undefined || day === undefined)
    return null
  if (month < 1 || month > 12) return null
  if (day < 1 || day > monthLength(year, month)) return null
  return { year, month, day }
}

/** Days in `month` (1-based) of `year`. */
function monthLength(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function pad(value: number, size: number): string {
  return String(value).padStart(size, "0")
}

function isoOf({ year, month, day }: CalendarDay): string {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

/**
 * Whether `iso` is a real calendar day in `YYYY-MM-DD` form.
 *
 * @example isCalendarDay("2028-02-29") // true
 */
export function isCalendarDay(iso: string): boolean {
  return calendarDay(iso) !== null
}

/**
 * `months` months after `first`, on the same day or the month's last day
 * when that month is shorter (the API's `months_after`).
 *
 * @example monthsAfter("2027-01-31", 1) // "2027-02-28"
 * @example monthsAfter("2027-01-31", 2) // "2027-03-31"
 */
export function monthsAfter(first: string, months: number): string {
  const start = calendarDay(first)
  if (!start)
    throw new RangeError(`expected a date as YYYY-MM-DD, got "${first}"`)
  const index = start.year * 12 + (start.month - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  const day = Math.min(start.day, monthLength(year, month))
  return isoOf({ year, month, day })
}

/**
 * The days the first installment may fall on for a sale made `today`.
 *
 * @example firstDueRange("2026-12-10") // { earliest: "2026-12-10", latest: "2027-12-10" }
 */
export function firstDueRange(today: string): {
  earliest: string
  latest: string
} {
  return { earliest: today, latest: monthsAfter(today, MAX_FIRST_DUE_MONTHS) }
}

/**
 * Where the first installment starts: the same day next month (or that
 * month's last day).
 *
 * @example defaultFirstDue("2027-01-31") // "2027-02-28"
 */
export function defaultFirstDue(today: string): string {
  return monthsAfter(today, 1)
}

export type PlannedInstallment = {
  /** 1-based. */
  number: number
  dueOn: string
  amountCents: number
}

/**
 * The installments of `amountCents` in `count` months from `firstDueOn`:
 * equal amounts, the leftover cents on the last. Callers check first that
 * the amount gives each at least 1 cent (`fiadoProblem`).
 *
 * @example installmentPlan(10_000, 3, "2027-01-31").map((i) => i.amountCents) // [3333, 3333, 3334]
 */
export function installmentPlan(
  amountCents: number,
  count: number,
  firstDueOn: string
): PlannedInstallment[] {
  const share = Math.floor(amountCents / count)
  const leftover = amountCents - share * count
  return Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    dueOn: monthsAfter(firstDueOn, index),
    amountCents: index === count - 1 ? share + leftover : share,
  }))
}

/**
 * The plan in one line, as she says it at the counter.
 *
 * @example planSummary(installmentPlan(10_000, 3, "2027-01-10")) // "3 parcelas de R$ 33,33, a última de R$ 33,34"
 * @example planSummary(installmentPlan(10_000, 1, "2027-01-10")) // "1 parcela de R$ 100,00 em 10/01/2027"
 */
export function planSummary(plan: readonly PlannedInstallment[]): string {
  const [first] = plan
  const last = plan.at(-1)
  if (!first || !last) return ""
  if (plan.length === 1)
    return `1 parcela de ${formatBrl(first.amountCents)} em ${formatDay(first.dueOn)}`
  const each = `${plan.length} parcelas de ${formatBrl(first.amountCents)}`
  if (last.amountCents === first.amountCents) return each
  return `${each}, a última de ${formatBrl(last.amountCents)}`
}

/**
 * Why fiado terms can't be sent, in pt-BR, or null. `amountCents` is the
 * fiado row's amount; `today` the sale's date (the API checks again on its
 * own clock).
 *
 * @example fiadoProblem({ amountCents: 2, count: 3, firstDueOn: "2027-01-10", hasCustomer: true, today: "2026-12-10" }) // "R$ 0,02 não dá 3 parcelas de pelo menos R$ 0,01. Diminua as parcelas."
 */
export function fiadoProblem(input: {
  amountCents: number
  count: number
  firstDueOn: string
  hasCustomer: boolean
  today: string
}): { field: "customer" | "count" | "firstDueOn"; message: string } | null {
  if (!input.hasCustomer)
    return { field: "customer", message: FIADO_NEEDS_CUSTOMER }
  if (
    !Number.isInteger(input.count) ||
    input.count < 1 ||
    input.count > MAX_INSTALLMENTS
  )
    return { field: "count", message: "Escolha de 1 a 12 parcelas." }
  const due = dueProblem(input.firstDueOn, input.today)
  if (due) return { field: "firstDueOn", message: due }
  if (input.amountCents < input.count)
    return {
      field: "count",
      message: `${formatBrl(input.amountCents)} não dá ${input.count} parcelas de pelo menos ${formatBrl(1)}. Diminua as parcelas.`,
    }
  return null
}

/** Fiado is on someone's account: the sale needs its customer. */
export const FIADO_NEEDS_CUSTOMER =
  "Fiado precisa de cliente: escolha quem vai pagar depois."

function dueProblem(firstDueOn: string, today: string): string | null {
  if (!isCalendarDay(firstDueOn)) return "Escolha a data da primeira parcela."
  const { earliest, latest } = firstDueRange(today)
  if (firstDueOn >= earliest && firstDueOn <= latest) return null
  return `A primeira parcela vence entre ${formatDay(earliest)} e ${formatDay(latest)}.`
}
