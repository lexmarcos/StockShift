import { classifyExpiry } from "./expiry"

// Her products print their expiry as month and year only ("03/28"), and the
// labels print "Val. MM/AA". So the entry asks for month/year and stores the
// month's last day (`YYYY-MM-DD`, what the API keeps): the same printed
// expiry always maps to the same lot day, and "expired" is judged on the
// last day it can be sold.

/** The API's `parse_expiry` range. */
const FIRST_YEAR = 2000
const LAST_YEAR = 2199
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const WITH_SLASH = /^(\d{1,2})\/(\d{2}|\d{4})$/
const DIGITS_ONLY = /^(\d{2})(\d{2}|\d{4})$/

export type MonthYearProblem = "incomplete" | "month" | "year"

export type MonthYearParse =
  | { ok: true; expiresOn: string | null }
  | { ok: false; reason: MonthYearProblem }

/**
 * The last day of `month` (1..12) in `year`, as `YYYY-MM-DD`.
 *
 * @example lastDayOfMonth(2028, 2) // "2028-02-29"
 */
export function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const mm = String(month).padStart(2, "0")
  return `${String(year).padStart(4, "0")}-${mm}-${String(day).padStart(2, "0")}`
}

function yearFrom(digits: string): number {
  return digits.length === 2 ? FIRST_YEAR + Number(digits) : Number(digits)
}

/**
 * What she typed as month/year ("0328", "03/28", "3/28", "03/2028"), as
 * the month's last day; `expiresOn: null` when empty (no expiry).
 *
 * @example parseMonthYear("3/28") // { ok: true, expiresOn: "2028-03-31" }
 * @example parseMonthYear("13/28") // { ok: false, reason: "month" }
 */
export function parseMonthYear(text: string): MonthYearParse {
  const value = text.trim()
  if (value === "") return { ok: true, expiresOn: null }
  const match = WITH_SLASH.exec(value) ?? DIGITS_ONLY.exec(value)
  if (!match) return { ok: false, reason: "incomplete" }
  const month = Number(match[1])
  const year = yearFrom(match[2] ?? "")
  if (month < 1 || month > 12) return { ok: false, reason: "month" }
  if (year < FIRST_YEAR || year > LAST_YEAR)
    return { ok: false, reason: "year" }
  return { ok: true, expiresOn: lastDayOfMonth(year, month) }
}

/**
 * A stored expiry as month/year: "03/28", with the whole year past 2099
 * ("03/2128") so two centuries never read alike.
 *
 * @example formatMonthYear("2028-03-31") // "03/28"
 */
export function formatMonthYear(iso: string): string {
  const match = ISO_DATE.exec(iso)
  if (!match)
    throw new RangeError(`expected a date as YYYY-MM-DD, got "${iso}"`)
  const year = match[1] ?? ""
  const shown = year.startsWith("20") ? year.slice(2) : year
  return `${match[2]}/${shown}`
}

/**
 * The field as she types on a numeric keyboard (no "/" key on iPhones):
 * only digits and one slash; a dot, dash or space is a slash; past two
 * digits without one, the slash goes in ("0328" → "03/28"). Two digits
 * alone stay as they are, so deleting the slash never puts it back.
 *
 * @example typeMonthYear("0328") // "03/28"
 * @example typeMonthYear("3.28") // "3/28"
 */
export function typeMonthYear(raw: string): string {
  const unified = raw.replace(/[.\-\s]/g, "/").replace(/[^\d/]/g, "")
  const slash = unified.indexOf("/")
  const before = slash === -1 ? unified : unified.slice(0, slash)
  const after = slash === -1 ? "" : unified.slice(slash + 1).replace(/\//g, "")
  if (slash === -1 && before.length <= 2) return before
  const rest = slash === -1 ? before.slice(2) : after
  return `${before.slice(0, 2)}/${rest.slice(0, 4)}`
}

/**
 * On leaving the field: a valid month/year in its usual spelling ("3/28" →
 * "03/28"); anything else stays as typed, for its message.
 *
 * @example tidyMonthYear("3/2028") // "03/28"
 */
export function tidyMonthYear(text: string): string {
  const parsed = parseMonthYear(text)
  return parsed.ok && parsed.expiresOn !== null
    ? formatMonthYear(parsed.expiresOn)
    : text
}

/**
 * The expiry in words for the entry and its lines, as month/year:
 * "Validade 03/28", "Validade 12/26 · vence em 12 dias", "Validade 11/26 ·
 * vencido". Null without an expiry.
 *
 * @example expiryMonthText("2026-12-31", "2026-12-19") // "Validade 12/26 · vence em 12 dias"
 */
export function expiryMonthText(
  expiresOn: string | null | undefined,
  today: string
): string | null {
  if (expiresOn == null) return null
  const shown = `Validade ${formatMonthYear(expiresOn)}`
  const state = classifyExpiry(expiresOn, today)
  if (state.kind === "expired") return `${shown} · vencido`
  if (state.kind !== "soon") return shown
  if (state.days === 0) return `${shown} · vence hoje`
  if (state.days === 1) return `${shown} · vence amanhã`
  return `${shown} · vence em ${state.days} dias`
}
