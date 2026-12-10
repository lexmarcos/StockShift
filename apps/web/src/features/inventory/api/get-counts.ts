import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { CountPage, CountStatus } from "@/types/api"

import { countPageSchema } from "./move-schemas"

export type CountFilters = {
  /** null = every store she reaches. */
  storeId: string | null
  status: CountStatus | null
}

/**
 * The query string for one page: only what's in use.
 *
 * @example countListQuery({ storeId: "s1", status: "open" }, null) // "store_id=s1&status=open"
 */
export function countListQuery(
  filters: CountFilters,
  cursor: string | null
): string {
  const params = new URLSearchParams()
  if (filters.storeId) params.set("store_id", filters.storeId)
  if (filters.status) params.set("status", filters.status)
  if (cursor) params.set("cursor", cursor)
  return params.toString()
}

/** `GET /stock/counts`: one page of her stores' counts, newest first. */
export function getCounts(
  filters: CountFilters,
  cursor: string | null
): Promise<CountPage> {
  const query = countListQuery(filters, cursor)
  return api.get(
    query ? `/stock/counts?${query}` : "/stock/counts",
    countPageSchema
  )
}

export function getCountsQueryOptions(filters: CountFilters) {
  return infiniteQueryOptions({
    queryKey: ["stock", "counts", filters],
    queryFn: ({ pageParam }) => getCounts(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: CountPage) => last.next_cursor,
  })
}

/** @example const open = useCounts({ storeId: null, status: "open" }) */
export function useCounts(filters: CountFilters) {
  return useInfiniteQuery(getCountsQueryOptions(filters))
}
