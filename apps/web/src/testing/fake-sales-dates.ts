import { parseDay } from "@/testing/fake-sales-fiado-rules"

// The day a sale or a customer payment happened, as FakeSalesApi judges it
// (sales-domain `business_date.rs`), with the API's exact details. Written
// apart from the app's `business-day.ts`.

/** The API's `MAX_DAYS_BACK`. */
const DAYS_BACK = 60

/** `BusinessDate::parse`: a real day in YYYY-MM-DD form, or the 422 detail. */
export function dateFormProblem(
  field: string,
  raw: string | null | undefined
): string | null {
  return raw == null || parseDay(raw) !== null
    ? null
    : `${field} ${JSON.stringify(raw)} is not a date in YYYY-MM-DD form`
}

/** `BusinessDate::recorded_on`: up to 60 days back, never ahead. */
export function dateRangeProblem(
  field: string,
  day: string,
  today: string
): string | null {
  const back = new Date(`${today}T00:00:00Z`)
  back.setUTCDate(back.getUTCDate() - DAYS_BACK)
  const earliest = back.toISOString().slice(0, 10)
  if (day >= earliest && day <= today) return null
  return `${field} is ${day}; it must be between ${earliest} (${DAYS_BACK} days back) and ${today} (today)`
}
