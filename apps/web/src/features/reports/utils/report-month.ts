import type { ReportPeriod } from "@/types/api"

// Months of the reports, as `YYYY-MM` text (the API's `month`, and `?mes=`
// in the address). Arithmetic on the numbers, never on a local `Date`: the
// phone's time zone can't shift a month.

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/
/** The API's bound for typos (`report_month.rs`). */
const EARLIEST_MONTH = "2000-01"

const MONTH_NAMES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
]

function monthParts(month: string): { year: number; index: number } {
  const match = MONTH.exec(month)
  if (!match)
    throw new RangeError(`expected a month as YYYY-MM, got "${month}"`)
  return { year: Number(match[1]), index: Number(match[2]) - 1 }
}

/** @example monthOf("2026-12-25") // "2026-12" */
export function monthOf(day: string): string {
  return day.slice(0, 7)
}

/**
 * The month in the address, or null for the current one: nothing there, not
 * a month, or one that hasn't come.
 *
 * @example chosenMonth("2026-11", "2026-12-25") // "2026-11"
 * @example chosenMonth("2027-01", "2026-12-25") // null
 */
export function chosenMonth(raw: string | null, today: string): string | null {
  if (raw === null || !MONTH.test(raw)) return null
  return raw >= EARLIEST_MONTH && raw < monthOf(today) ? raw : null
}

/** @example monthsAway("2026-12", 1) // "2027-01" */
export function monthsAway(month: string, count: number): string {
  const { year, index } = monthParts(month)
  const months = year * 12 + index + count
  const next = String((months % 12) + 1).padStart(2, "0")
  return `${Math.floor(months / 12)}-${next}`
}

/** @example monthName("2026-12") // "dezembro" */
export function monthName(month: string): string {
  return MONTH_NAMES[monthParts(month).index] ?? month
}

/** @example monthTitle("2026-12") // "dezembro de 2026" */
export function monthTitle(month: string): string {
  return `${monthName(month)} de ${monthParts(month).year}`
}

function lastDay(month: string): number {
  const { year, index } = monthParts(month)
  return new Date(Date.UTC(year, index + 1, 0)).getUTCDate()
}

/**
 * All the days of a month, for the reports that take a period. The current
 * month too: nothing is dated after today, so its end adds nothing.
 *
 * @example monthDays("2026-11") // { from: "2026-11-01", to: "2026-11-30" }
 */
export function monthDays(month: string): ReportPeriod {
  return { from: `${month}-01`, to: `${month}-${lastDay(month)}` }
}

/**
 * The start of a month in words: "1 a 25 de novembro", or only the month's
 * name when it is whole. With the year when it isn't `year`.
 *
 * @example periodWords({ from: "2026-11-01", to: "2026-11-25" }, 2026) // "1 a 25 de novembro"
 * @example periodWords({ from: "2025-12-01", to: "2025-12-31" }, 2026) // "dezembro de 2025"
 */
export function periodWords(period: ReportPeriod, year: number): string {
  const month = monthOf(period.to)
  const name =
    monthParts(month).year === year ? monthName(month) : monthTitle(month)
  const until = Number(period.to.slice(8))
  if (until === lastDay(month)) return name
  return until === 1 ? `1º de ${name}` : `1 a ${until} de ${name}`
}
