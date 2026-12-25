import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { SalesByProduct } from "@/types/api"

import type { RankingFilters } from "./get-sales-by-brand"
import { reportPath } from "./report-path"
import { salesByProductSchema } from "./schemas"

/** `GET /reports/sales-by-product`: variants sold in the period, the most first, 30 per page. */
export function getSalesByProduct(
  filters: RankingFilters,
  cursor: string | null
): Promise<SalesByProduct> {
  return api.get(
    reportPath("/reports/sales-by-product", {
      ...filters.period,
      store_id: filters.storeId,
      order_by: filters.order,
      cursor,
    }),
    salesByProductSchema
  )
}

// A cursor carries its order, so the order is part of the key.
export function getSalesByProductQueryOptions(filters: RankingFilters) {
  return infiniteQueryOptions({
    queryKey: ["sales", "reports", "by-product", filters],
    queryFn: ({ pageParam }) => getSalesByProduct(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: SalesByProduct) => last.next_cursor,
  })
}

/** @example const report = useSalesByProduct(filters) */
export function useSalesByProduct(filters: RankingFilters) {
  return useInfiniteQuery(getSalesByProductQueryOptions(filters))
}
