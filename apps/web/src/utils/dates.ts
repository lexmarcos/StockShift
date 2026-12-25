import { COMPANY_TIME_ZONE } from "./expiry"

const MOMENT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: COMPANY_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})

/**
 * An instant from the API as she reads it, in the company's time zone.
 *
 * @example formatMoment("2026-12-09T15:00:00Z") // "09/12/2026, 12:00"
 */
export function formatMoment(iso: string): string {
  return MOMENT.format(new Date(iso))
}

const SHORT_MOMENT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: COMPANY_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
})

/**
 * An instant a day or so away, as she says it, in the company's time zone
 * (the year would only be noise).
 *
 * @example formatShortMoment("2026-12-17T18:10:00Z") // "17/12 às 15:10"
 */
export function formatShortMoment(iso: string): string {
  const parts = SHORT_MOMENT.formatToParts(new Date(iso))
  const part = (type: string) => parts.find((p) => p.type === type)?.value
  return `${part("day")}/${part("month")} às ${part("hour")}:${part("minute")}`
}

/**
 * How long something has been late, as a phrase.
 *
 * @example daysLateWords(40) // "há 40 dias"
 */
export function daysLateWords(days: number): string {
  return days === 1 ? "há 1 dia" : `há ${days} dias`
}
