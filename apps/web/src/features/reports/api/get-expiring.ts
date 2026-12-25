import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { ExpiringReport } from "@/types/api"

import { reportPath } from "./report-path"
import { expiringReportSchema } from "./schemas"

/** `GET /reports/expiring`: lots expired or within 90 days of it, the soonest first, 30 per page. */
export function getExpiring(
  storeId: string | null,
  cursor: string | null
): Promise<ExpiringReport> {
  return api.get(
    reportPath("/reports/expiring", { store_id: storeId, cursor }),
    expiringReportSchema
  )
}

// Under `["stock"]`: a write-off or a sale refreshes it.
export function getExpiringQueryOptions(storeId: string | null) {
  return infiniteQueryOptions({
    queryKey: ["stock", "reports", "expiring", storeId],
    queryFn: ({ pageParam }) => getExpiring(storeId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: ExpiringReport) => last.next_cursor,
  })
}

/** @example const report = useExpiring(storeId) */
export function useExpiring(storeId: string | null) {
  return useInfiniteQuery(getExpiringQueryOptions(storeId))
}
