import { formatMoment } from "@/utils/dates"
import { companyToday, daysBetween, formatDay } from "@/utils/expiry"

import { isCalendarDay } from "./installment-plan"

// The day a sale or a fiado payment happened. Usually today, and then
// nothing is asked or sent; typed in days later, she picks the day and the
// API judges expiry, fiado's first due date and what a payment settles by
// it (sales-domain `business_date.rs`, migration 0033). The instant it was
// recorded (`sold_at`, `received_at`) stays apart.

/** How late a sale or a payment may be typed in (the API's `MAX_DAYS_BACK`). */
export const MAX_DAYS_BACK = 60

const DAY_MS = 86_400_000

/**
 * The days that may be picked on `today`.
 *
 * @example businessDayRange("2026-12-25") // { earliest: "2026-10-26", latest: "2026-12-25" }
 */
export function businessDayRange(today: string): {
  earliest: string
  latest: string
} {
  const back = Date.parse(`${today}T00:00:00Z`) - MAX_DAYS_BACK * DAY_MS
  return {
    earliest: new Date(back).toISOString().slice(0, 10),
    latest: today,
  }
}

/** The words for a day out of range, also for the API's refusal. */
export function dayRangeWords(earliest: string, latest: string): string {
  return `Escolha uma data entre ${formatDay(earliest)} e ${formatDay(latest)}.`
}

/**
 * What is wrong with the day she picked, or null. `undefined` = today.
 *
 * @example businessDayProblem("2026-12-26", "2026-12-25") // "Escolha uma data entre 26/10/2026 e 25/12/2026."
 */
export function businessDayProblem(
  day: string | undefined,
  today: string
): string | null {
  if (day === undefined) return null
  if (!isCalendarDay(day)) return "Escolha a data."
  const { earliest, latest } = businessDayRange(today)
  return day < earliest || day > latest ? dayRangeWords(earliest, latest) : null
}

/**
 * The day to judge by: the one picked, or today while it is none she can use.
 *
 * @example businessDay(undefined, "2026-12-25") // "2026-12-25"
 */
export function businessDay(day: string | undefined, today: string): string {
  return day !== undefined && businessDayProblem(day, today) === null
    ? day
    : today
}

/**
 * How long ago `day` was, in words.
 *
 * @example daysAgoWords("2026-12-20", "2026-12-25") // "há 5 dias"
 */
export function daysAgoWords(day: string, today: string): string {
  const days = daysBetween(day, today)
  return days === 1 ? "ontem" : `há ${days} dias`
}

/**
 * When it happened: day and time when it was recorded that same day; only
 * the day when it was typed in later (nobody recorded the time).
 *
 * @example happenedWhen("2026-12-20", "2026-12-25T15:00:00Z") // "20/12/2026"
 */
export function happenedWhen(on: string, recordedAt: string): string {
  return recordedLater(on, recordedAt) === null
    ? formatMoment(recordedAt)
    : formatDay(on)
}

/**
 * The day it was typed in, when that was after it happened; else null.
 *
 * @example recordedLater("2026-12-20", "2026-12-25T15:00:00Z") // "25/12/2026"
 */
export function recordedLater(on: string, recordedAt: string): string | null {
  const recorded = companyToday(new Date(recordedAt))
  return recorded === on ? null : formatDay(recorded)
}
