import { problem } from "@/testing/fake-http"
import { addDays } from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import type { ReportPeriod } from "@/types/api"

// What every `GET /reports/*` of the API does before it adds anything up
// (apps/api `ReportProof`, `begin_report`, `kernel::DatePeriod`,
// `platform::cursor`), for the sales' and the stock's fakes. Written apart
// from the app's own month and date code.

/** The API's `PAGE_SIZE`. */
export const REPORT_PAGE_SIZE = 30

type Asked = {
  query: URLSearchParams
  me: { user_id: string; permissions: string[] }
}

/** `reports.view`, before the query is even read. */
export function needsReports(call: Asked): Response | null {
  return call.me.permissions.includes("reports.view")
    ? null
    : problem(403, "missing permission reports.view")
}

/** The stores a report adds up: the one asked for, or every one she reaches. */
export function reportStores(
  call: Asked,
  store: InventoryStore
): Set<string> | Response {
  const asked = call.query.get("store_id")
  if (asked === null)
    return new Set(store.accessibleStores(call.me.user_id).map((s) => s.id))
  return store.canAccess(call.me.user_id, asked)
    ? new Set([asked])
    : problem(404, `store ${asked} not found`)
}

function isDay(raw: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(raw) &&
    !Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) &&
    new Date(`${raw}T00:00:00Z`).toISOString().startsWith(raw)
  )
}

/** `DatePeriod::parse`: two dates, in order, at most 366 days. */
export function reportPeriod(query: URLSearchParams): ReportPeriod | Response {
  const [from, to] = [query.get("from"), query.get("to")]
  if (from === null || to === null)
    return problem(
      422,
      `query: Failed to deserialize query string: missing field \`${from === null ? "from" : "to"}\``
    )
  for (const [field, value] of [
    ["from", from],
    ["to", to],
  ] as const)
    if (!isDay(value))
      return problem(
        422,
        `${field} ${JSON.stringify(value)} is not a date in YYYY-MM-DD form`
      )
  if (from > to)
    return problem(
      422,
      `the period starts on ${from} and ends on ${to}: from must not be after to`
    )
  if (addDays(from, 365) < to)
    return problem(
      422,
      `the period ${from} to ${to} has too many days; at most 366`
    )
  return { from, to }
}

/** Whether `day` is in the period, both ends included. */
export function within(period: ReportPeriod, day: string): boolean {
  return day >= period.from && day <= period.to
}

/**
 * One page of `rows`, already in the API's order. The cursor carries `order`
 * (a ranking's): used with another one it is refused, like the API's.
 */
export function reportPage<Row>(
  rows: readonly Row[],
  query: URLSearchParams,
  { size, order = "" }: { size: number; order?: string }
): { items: Row[]; next_cursor: string | null } | Response {
  const cursor = query.get("cursor")
  const [made = "", at = ""] = cursor?.split("@") ?? [order, "0"]
  if (made !== order || !/^\d+$/.test(at))
    return problem(
      422,
      "cursor is invalid: pass next_cursor from the previous page"
    )
  const end = Number(at) + size
  return {
    items: rows.slice(Number(at), end),
    next_cursor: end < rows.length ? `${order}@${end}` : null,
  }
}

/** @example total(rows, (row) => row.units) */
export function total<Row>(
  rows: Iterable<Row>,
  of: (row: Row) => number
): number {
  let sum = 0
  for (const row of rows) sum += of(row)
  return sum
}

/** The local day (America/Fortaleza, UTC−3) of an instant. */
export function localDay(iso: string): string {
  return new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10)
}
