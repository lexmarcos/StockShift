import { useLocation, useSearchParams } from "react-router"

import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { SalesOrder } from "@/types/api"

export type RankingKind = "brands" | "products"

const KIND_PARAM = "ver"
const PRODUCTS = "produtos"
const ORDER_PARAM = "ordem"

/** The orders in the address; by value is the default and isn't there. */
const ORDERS: ReadonlyArray<{ value: SalesOrder; param: string | null }> = [
  { value: "net", param: null },
  { value: "units", param: "unidades" },
  { value: "profit", param: "lucro" },
]

/**
 * What the ranking shows, kept in the address (`?ver=produtos`,
 * `?ordem=unidades`): brands or products, and by what. Without `costs.view`
 * there is no order by profit, not even from a link: the API refuses it.
 *
 * @example const { kind, order, orders, showKind, orderBy } = useRankingView()
 */
export function useRankingView() {
  const seesCosts = hasPermission(useUser(), PERMISSIONS.costsView)
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  const orders = ORDERS.filter(({ value }) => value !== "profit" || seesCosts)
  const asked = params.get(ORDER_PARAM)
  const order = orders.find(({ param }) => param === asked)?.value ?? "net"
  const set = (name: string, value: string | null) =>
    setParams(
      (current) => {
        const query = new URLSearchParams(current)
        if (value === null) query.delete(name)
        else query.set(name, value)
        return query
      },
      // The state too: it says where the page was opened from (`useWayBack`).
      { replace: true, state }
    )
  const kind: RankingKind =
    params.get(KIND_PARAM) === PRODUCTS ? "products" : "brands"
  return {
    kind,
    order,
    orders: orders.map(({ value }) => value),
    showKind: (next: RankingKind) =>
      set(KIND_PARAM, next === "products" ? PRODUCTS : null),
    orderBy: (next: SalesOrder) =>
      set(ORDER_PARAM, ORDERS.find((o) => o.value === next)?.param ?? null),
  }
}
