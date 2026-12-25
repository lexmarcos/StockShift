import { addDays, foldText, shownCost } from "@/testing/fake-inventory-rules"
import { total } from "@/testing/fake-report-rules"
import type { SalesCall } from "@/testing/fake-sales-customers"
import type { StoredSale } from "@/testing/fake-sales-views"
import type { SoldTotals, VariantRef } from "@/types/api"

// The sums behind the sales reports' fake (`fake-sales-reports.ts`): a
// month's days, a sale's total shared among its units, and the rankings.

export const ORDERS = ["net", "units", "profit"] as const
export type Order = (typeof ORDERS)[number]

/** One unit sold: its share of the sale's total, and its cost. */
export type SoldUnit = {
  variant: VariantRef
  storeId: string
  net: number
  cost: number
}

function lastDayOf(month: string): string {
  const [year = 0, index = 1] = month.split("-").map(Number)
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10)
}

/** `ReportMonth`: the month's days so far, and those it is compared with. */
export function monthPeriods(month: string, today: string) {
  const finished = month < today.slice(0, 7)
  const current = {
    from: `${month}-01`,
    to: finished ? lastDayOf(month) : today,
  }
  const last = addDays(current.from, -1)
  const sameDay = `${last.slice(0, 8)}${today.slice(8)}`
  const to = finished || sameDay > last ? last : sameDay
  return { finished, current, previous: { from: `${last.slice(0, 8)}01`, to } }
}

/**
 * `sales_line_net_cents`: the total shared among the lines in proportion to
 * price, in code order, so the shares add up to it exactly.
 */
export function lineShares(sale: StoredSale): number[] {
  let until = 0
  let given = 0
  return sale.lines.map((line) => {
    until += line.priceCents
    const upTo =
      sale.subtotal === 0
        ? 0
        : Math.floor(
            (2 * sale.total * until + sale.subtotal) / (2 * sale.subtotal)
          )
    const share = upTo - given
    given = upTo
    return share
  })
}

export function soldTotals(
  call: SalesCall,
  units: readonly SoldUnit[]
): SoldTotals {
  return {
    units: units.length,
    net_cents: total(units, (unit) => unit.net),
    profit_cents: shownCost(
      call.me,
      total(units, (unit) => unit.net - unit.cost)
    ),
  }
}

/** Units grouped by `key`, the most of `order` first, then by name. */
export function ranked<Key extends { id: string; name: string }>(
  units: readonly SoldUnit[],
  order: Order,
  key: (unit: SoldUnit) => Key
): Array<{ of: Key; units: SoldUnit[] }> {
  const groups = new Map<string, { of: Key; units: SoldUnit[] }>()
  for (const unit of units) {
    const of = key(unit)
    const group = groups.get(of.id) ?? { of, units: [] }
    group.units.push(unit)
    groups.set(of.id, group)
  }
  const value = (rows: readonly SoldUnit[]): number => {
    if (order === "units") return rows.length
    return total(rows, (u) => (order === "net" ? u.net : u.net - u.cost))
  }
  return [...groups.values()].toSorted(
    (a, b) =>
      value(b.units) - value(a.units) ||
      foldText(a.of.name).localeCompare(foldText(b.of.name)) ||
      a.of.id.localeCompare(b.of.id)
  )
}
