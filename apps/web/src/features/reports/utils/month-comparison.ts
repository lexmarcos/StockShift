import type { MonthReport } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { monthOf, monthsAway } from "./report-month"

/**
 * Whether the month before is worth showing: only when she was already
 * selling in the app on its first day. Compared with half a month, any
 * month looks good.
 *
 * @example canCompare(report) // false in her first two months
 */
export function canCompare(report: MonthReport): boolean {
  const { first_sale_on, previous } = report
  return first_sale_on != null && first_sale_on <= previous.period.from
}

/**
 * The first month with a whole month of sales before it.
 *
 * @example firstComparedMonth("2026-12-10") // "2027-02"
 * @example firstComparedMonth("2026-12-01") // "2027-01"
 */
export function firstComparedMonth(firstSaleOn: string): string {
  const month = monthOf(firstSaleOn)
  return monthsAway(month, firstSaleOn.endsWith("-01") ? 1 : 2)
}

/**
 * How the month stands against the one before, without a verdict.
 *
 * @example moneyDifference(50000, 45000) // "R$ 50,00 a mais"
 */
export function moneyDifference(current: number, previous: number): string {
  if (current === previous) return "o mesmo valor"
  const difference = formatBrl(Math.abs(current - previous))
  return `${difference} ${current > previous ? "a mais" : "a menos"}`
}

/** @example countDifference(12, 15) // "3 a menos" */
export function countDifference(current: number, previous: number): string {
  if (current === previous) return "a mesma quantidade"
  return `${Math.abs(current - previous)} ${current > previous ? "a mais" : "a menos"}`
}
