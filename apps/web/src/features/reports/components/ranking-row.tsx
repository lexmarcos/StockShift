import { Link } from "react-router"

import { ROW_LINK_CLASS } from "@/components/row-link"
import type { SalesOrder, SoldTotals } from "@/types/api"
import { formatBrl, formatSignedBrl } from "@/utils/money"
import { unitCount } from "@/utils/variant-words"

import { profitLine } from "../utils/report-words"
import { RankBar } from "./report-parts"

/**
 * What a ranking orders by, as a number.
 *
 * @example rankedValue(brand.sold, "units") // 12
 */
export function rankedValue(sold: SoldTotals, order: SalesOrder): number {
  if (order === "units") return sold.units
  if (order === "profit") return sold.profit_cents ?? 0
  return sold.net_cents
}

/** The ranked figure stands out on the right; the others go below. */
function rowWords(sold: SoldTotals, order: SalesOrder) {
  const units = unitCount(sold.units)
  const value = formatBrl(sold.net_cents)
  const profit = profitLine(sold)
  if (order === "units") return { main: units, rest: [value, profit] }
  if (order === "profit" && sold.profit_cents !== null)
    return {
      main: formatSignedBrl(sold.profit_cents),
      rest: [`vendeu ${value}`, units],
    }
  return { main: value, rest: [units, profit] }
}

/**
 * One brand or product of a ranking: name, the ranked figure, its bar next
 * to the first one's, and the other figures. `to` makes the row a link.
 *
 * @example <RankingRow name="Natura" sold={brand.sold} order="net" longest={first} />
 */
export function RankingRow(props: {
  name: string
  detail?: string | null
  sold: SoldTotals
  order: SalesOrder
  longest: number
  to?: string
  /** Router state for the page it opens (`useComingFrom`). */
  state?: unknown
}) {
  const { main, rest } = rowWords(props.sold, props.order)
  const content = (
    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="min-w-0 text-base font-medium break-words">
          {props.name}
        </span>
        <span className="ml-auto text-base font-medium tabular-nums">
          {main}
        </span>
      </span>
      <RankBar
        value={rankedValue(props.sold, props.order)}
        longest={props.longest}
      />
      <span className="text-sm text-muted-foreground tabular-nums">
        {[props.detail, ...rest].filter(Boolean).join(" · ")}
      </span>
    </span>
  )
  return (
    <li className="border-b last:border-b-0">
      {props.to ? (
        <Link to={props.to} state={props.state} className={ROW_LINK_CLASS}>
          {content}
        </Link>
      ) : (
        <div className="flex min-h-16 items-center px-4 py-3">{content}</div>
      )}
    </li>
  )
}
