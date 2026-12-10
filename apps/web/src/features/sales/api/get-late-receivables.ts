import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { LatePage } from "@/types/api"

import { latePageSchema } from "./schemas"

/**
 * `GET /receivables/late`: customers with installments past due in her
 * stores, the longest overdue first, 30 per page.
 */
export function getLateReceivables(cursor: string | null): Promise<LatePage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""
  return api.get(`/receivables/late${query}`, latePageSchema)
}

// Under `["customers"]`, so sales, payments and cancellations refresh it.
export function getLateReceivablesQueryOptions() {
  return infiniteQueryOptions({
    queryKey: ["customers", "late"],
    queryFn: ({ pageParam }) => getLateReceivables(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: LatePage) => last.next_cursor,
  })
}

/** @example const late = useLateReceivables() */
export function useLateReceivables() {
  return useInfiniteQuery(getLateReceivablesQueryOptions())
}
