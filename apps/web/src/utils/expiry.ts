// Expiry dates are calendar days (`YYYY-MM-DD`), not instants: "today" is
// the company's day in America/Fortaleza (UTC−3, no daylight saving), and
// days are counted with Date.UTC so the phone's own time zone never shifts a
// date. Never `new Date("2026-12-09")` with local getters: that's midnight
// UTC, the evening before in Brazil.

export const COMPANY_TIME_ZONE = "America/Fortaleza"

/** "Vence em breve" on the stock list: in stock and expiring within this many days. */
export const EXPIRING_SOON_DAYS = 60

/** The entry form warns when a lot expires in fewer days than this. */
export const SHORT_EXPIRY_DAYS = 30

const DAY_MS = 86_400_000
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Today's date in the company's time zone.
 *
 * @example companyToday(new Date("2026-12-10T02:00:00Z")) // "2026-12-09" (23:00 in Natal)
 */
export function companyToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)?.value
  return `${part("year")}-${part("month")}-${part("day")}`
}

function utcDay(iso: string): number {
  const match = ISO_DATE.exec(iso)
  if (!match)
    throw new RangeError(`expected a date as YYYY-MM-DD, got "${iso}"`)
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

/**
 * Whole days from `from` to `to` (negative when `to` is earlier).
 *
 * @example daysBetween("2026-12-09", "2026-12-21") // 12
 */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcDay(to) - utcDay(from)) / DAY_MS)
}

/**
 * Where a lot stands. Expired = the expiry day is before today (the
 * contract's rule): a lot that expires today can still be sold today.
 */
export type ExpiryState =
  | { kind: "none" }
  | { kind: "expired" }
  | { kind: "soon"; days: number }
  | { kind: "later"; days: number }

/**
 * @example classifyExpiry("2026-12-21", "2026-12-09") // { kind: "soon", days: 12 }
 * @example classifyExpiry("2026-12-08", "2026-12-09") // { kind: "expired" }
 */
export function classifyExpiry(
  expiresOn: string | null | undefined,
  today: string
): ExpiryState {
  if (expiresOn == null) return { kind: "none" }
  const days = daysBetween(today, expiresOn)
  if (days < 0) return { kind: "expired" }
  if (days <= EXPIRING_SOON_DAYS) return { kind: "soon", days }
  return { kind: "later", days }
}

/**
 * "03/12/2026", for showing a stored date.
 *
 * @example formatDay("2026-12-03") // "03/12/2026"
 */
export function formatDay(iso: string): string {
  const match = ISO_DATE.exec(iso)
  if (!match)
    throw new RangeError(`expected a date as YYYY-MM-DD, got "${iso}"`)
  return `${match[3]}/${match[2]}/${match[1]}`
}

/**
 * The expiry in words, never by color alone (CLAUDE.md "Accessibility"):
 * "Vencido", "Vence hoje", "Vence amanhã", "Vence em 12 dias", or the date
 * when it's far off. Null without an expiry.
 *
 * @example expiryText("2026-12-21", "2026-12-09") // "Vence em 12 dias"
 */
export function expiryText(
  expiresOn: string | null | undefined,
  today: string
): string | null {
  const state = classifyExpiry(expiresOn, today)
  if (state.kind === "none" || expiresOn == null) return null
  if (state.kind === "expired") return `Vencido em ${formatDay(expiresOn)}`
  if (state.kind === "later") return `Vence em ${formatDay(expiresOn)}`
  if (state.days === 0) return "Vence hoje"
  if (state.days === 1) return "Vence amanhã"
  return `Vence em ${state.days} dias`
}

/**
 * The entry form's warning for a lot's expiry, or null when it's fine.
 *
 * @example entryExpiryWarning("2026-12-01", "2026-12-09") // "Este lote já venceu. …"
 */
export function entryExpiryWarning(
  expiresOn: string,
  today: string
): string | null {
  const days = daysBetween(today, expiresOn)
  if (days < 0)
    return "Este lote já venceu. Confira a data; vencidos só saem do estoque por baixa."
  if (days >= SHORT_EXPIRY_DAYS) return null
  return `${expiryText(expiresOn, today)}: pouco tempo para vender.`
}
