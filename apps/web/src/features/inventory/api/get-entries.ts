import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { EntryPage } from "@/types/api"

import { entryPageSchema } from "./schemas"

/**
 * `GET /stock/entries`: one page of entries, newest first, in the stores
 * she reaches (the API scopes them).
 *
 * @example getEntries(null) // first page
 */
export function getEntries(cursor: string | null): Promise<EntryPage> {
  const query = cursor ? `?${new URLSearchParams({ cursor }).toString()}` : ""
  return api.get(`/stock/entries${query}`, entryPageSchema)
}

export function getEntriesQueryOptions() {
  return infiniteQueryOptions({
    queryKey: ["stock", "entries"],
    queryFn: ({ pageParam }) => getEntries(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: EntryPage) => last.next_cursor,
  })
}

/** @example const entries = useEntries() */
export function useEntries() {
  return useInfiniteQuery(getEntriesQueryOptions())
}
