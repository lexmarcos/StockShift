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
