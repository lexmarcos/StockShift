import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { RunningLow } from "@/types/api"

import { reportPath } from "./report-path"
import { runningLowSchema } from "./schemas"

/** `GET /reports/running-low`: what sold lately and has little left, 30 per page. */
export function getRunningLow(
  storeId: string | null,
  cursor: string | null
): Promise<RunningLow> {
  return api.get(
    reportPath("/reports/running-low", { store_id: storeId, cursor }),
    runningLowSchema
  )
}

// Under `["stock"]`: sales, entries and transfers all refresh it.
export function getRunningLowQueryOptions(storeId: string | null) {
  return infiniteQueryOptions({
    queryKey: ["stock", "reports", "running-low", storeId],
    queryFn: ({ pageParam }) => getRunningLow(storeId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: RunningLow) => last.next_cursor,
  })
}

/** @example const report = useRunningLow(storeId) */
export function useRunningLow(storeId: string | null) {
  return useInfiniteQuery(getRunningLowQueryOptions(storeId))
}
