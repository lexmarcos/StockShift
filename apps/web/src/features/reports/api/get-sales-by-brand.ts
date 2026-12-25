import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { ReportPeriod, SalesByBrand, SalesOrder } from "@/types/api"

import { reportPath } from "./report-path"
import { salesByBrandSchema } from "./schemas"

/** `order: "profit"` needs `costs.view`: the API answers 403 without it. */
export type RankingFilters = {
  period: ReportPeriod
  storeId: string | null
  order: SalesOrder
}

/** `GET /reports/sales-by-brand`: every brand sold in the period, the most first. */
export function getSalesByBrand(
  filters: RankingFilters
): Promise<SalesByBrand> {
  return api.get(
    reportPath("/reports/sales-by-brand", {
      ...filters.period,
      store_id: filters.storeId,
      order_by: filters.order,
    }),
    salesByBrandSchema
  )
}

export function getSalesByBrandQueryOptions(filters: RankingFilters) {
  return queryOptions({
    queryKey: ["sales", "reports", "by-brand", filters],
    queryFn: () => getSalesByBrand(filters),
  })
}

/** @example const brands = useSalesByBrand({ period, storeId, order: "net" }) */
export function useSalesByBrand(filters: RankingFilters) {
  return useQuery(getSalesByBrandQueryOptions(filters))
}
