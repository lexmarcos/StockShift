import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { LossesReport, ReportPeriod } from "@/types/api"

import { reportPath } from "./report-path"
import { lossesReportSchema } from "./schemas"

export type LossesFilters = { period: ReportPeriod; storeId: string | null }

/** `GET /reports/losses`: units written off in the period, by reason. */
export function getLosses(filters: LossesFilters): Promise<LossesReport> {
  return api.get(
    reportPath("/reports/losses", {
      ...filters.period,
      store_id: filters.storeId,
    }),
    lossesReportSchema
  )
}

// Under `["stock"]`: a write-off refreshes it.
export function getLossesQueryOptions(filters: LossesFilters) {
  return queryOptions({
    queryKey: ["stock", "reports", "losses", filters],
    queryFn: () => getLosses(filters),
  })
}

/** @example const losses = useLosses({ period: monthDays("2026-12"), storeId }) */
export function useLosses(filters: LossesFilters) {
  return useQuery(getLossesQueryOptions(filters))
}
