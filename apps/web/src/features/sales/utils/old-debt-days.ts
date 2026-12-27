import { isCalendarDay, monthsAfter } from "./installment-plan"

// The days an old debt may have (the API's `old_debt.rs`): nothing before
// 2000, a balance's day up to today, a deadline (past ones too: a card may
// be late already) up to 5 years ahead.

export const EARLIEST_OLD_DEBT_DAY = "2000-01-01"

const MAX_DUE_MONTHS = 60

/**
 * The last day a deadline may fall on.
 *
 * @example latestDueOn("2026-12-27") // "2031-12-27"
 */
export function latestDueOn(today: string): string {
  return monthsAfter(today, MAX_DUE_MONTHS)
}

/**
 * Whether `day` is a real day from 2000 to `latest`.
 *
 * @example isOldDebtDay("2026-12-28", "2026-12-27") // false
 */
export function isOldDebtDay(day: string, latest: string): boolean {
  return isCalendarDay(day) && day >= EARLIEST_OLD_DEBT_DAY && day <= latest
}
