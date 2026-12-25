import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { StockValue } from "@/types/api"

import { reportPath } from "./report-path"
import { stockValueSchema } from "./schemas"

/** `GET /reports/stock-value`: what the stock is worth now, by store and brand. */
export function getStockValue(storeId: string | null): Promise<StockValue> {
  return api.get(
    reportPath("/reports/stock-value", { store_id: storeId }),
    stockValueSchema
  )
}

// Under `["stock"]`: anything that moves a unit or a store's price refreshes it.
export function getStockValueQueryOptions(storeId: string | null) {
  return queryOptions({
    queryKey: ["stock", "reports", "value", storeId],
    queryFn: () => getStockValue(storeId),
  })
}

/** @example const value = useStockValue(storeId) */
export function useStockValue(storeId: string | null) {
  return useQuery(getStockValueQueryOptions(storeId))
}
