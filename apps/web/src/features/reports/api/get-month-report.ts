import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { MonthReport } from "@/types/api"

import { reportPath } from "./report-path"
import { monthReportSchema } from "./schemas"

/** `month` null = the current one (the API's clock); `storeId` null = her stores. */
export type MonthReportFilters = {
  month: string | null
  storeId: string | null
}

/** `GET /reports/month`: a month's sales, money received and profit. */
export function getMonthReport(
  filters: MonthReportFilters
): Promise<MonthReport> {
  return api.get(
    reportPath("/reports/month", {
      month: filters.month,
      store_id: filters.storeId,
    }),
    monthReportSchema
  )
}

// Under `["sales"]`: a sale, a payment or a cancellation refreshes it.
export function getMonthReportQueryOptions(filters: MonthReportFilters) {
  return queryOptions({
    queryKey: ["sales", "reports", "month", filters],
    queryFn: () => getMonthReport(filters),
  })
}

/** @example const report = useMonthReport({ month: "2026-11", storeId }) */
export function useMonthReport(filters: MonthReportFilters) {
  return useQuery(getMonthReportQueryOptions(filters))
}
