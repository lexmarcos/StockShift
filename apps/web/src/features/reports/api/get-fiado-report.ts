import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { FiadoReport } from "@/types/api"

import { reportPath } from "./report-path"
import { fiadoReportSchema } from "./schemas"

/** `GET /reports/fiado`: what customers owe, late ones first, 30 per page. */
export function getFiadoReport(
  storeId: string | null,
  cursor: string | null
): Promise<FiadoReport> {
  return api.get(
    reportPath("/reports/fiado", { store_id: storeId, cursor }),
    fiadoReportSchema
  )
}

// Under `["customers"]`, like the late list: sales, payments and
// cancellations refresh it.
export function getFiadoReportQueryOptions(storeId: string | null) {
  return infiniteQueryOptions({
    queryKey: ["customers", "reports", "fiado", storeId],
    queryFn: ({ pageParam }) => getFiadoReport(storeId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: FiadoReport) => last.next_cursor,
  })
}

/** @example const report = useFiadoReport(storeId) */
export function useFiadoReport(storeId: string | null) {
  return useInfiniteQuery(getFiadoReportQueryOptions(storeId))
}
