import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"

import type { StockOverviewPage } from "../types"
import { stockOverviewPageSchema } from "./schemas"

export type StockFilters = {
  /** null = every store she can reach. */
  storeId: string | null
  search: string
  /** "Vence em breve": only variants with units expiring within this many days. */
  expiringWithinDays: number | null
}

/**
 * The query string for one page: only what's in use.
 *
 * @example stockOverviewQuery({ storeId: "s1", search: "", expiringWithinDays: 60 }, null) // "store_id=s1&expiring_within_days=60"
 */
export function stockOverviewQuery(
  filters: StockFilters,
  cursor: string | null
): string {
  const params = new URLSearchParams()
  if (filters.storeId) params.set("store_id", filters.storeId)
  const search = filters.search.trim()
  if (search) params.set("search", search)
  if (filters.expiringWithinDays !== null)
    params.set("expiring_within_days", String(filters.expiringWithinDays))
  if (cursor) params.set("cursor", cursor)
  return params.toString()
}

/** `GET /stock/overview`: one page of variants with stock. */
export function getStockOverview(
  filters: StockFilters,
  cursor: string | null
): Promise<StockOverviewPage> {
  const query = stockOverviewQuery(filters, cursor)
  return api.get(
    query ? `/stock/overview?${query}` : "/stock/overview",
    stockOverviewPageSchema
  )
}

export function getStockOverviewQueryOptions(filters: StockFilters) {
  return infiniteQueryOptions({
    queryKey: ["stock", "overview", filters],
    queryFn: ({ pageParam }) => getStockOverview(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: StockOverviewPage) => last.next_cursor,
  })
}

/** @example const stock = useStockOverview({ storeId: null, search: "", expiringWithinDays: null }) */
export function useStockOverview(filters: StockFilters) {
  return useInfiniteQuery(getStockOverviewQueryOptions(filters))
}
