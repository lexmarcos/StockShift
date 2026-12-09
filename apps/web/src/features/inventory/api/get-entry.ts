import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { Entry } from "@/types/api"

import { entrySchema } from "./schemas"

/** `GET /stock/entries/{id}`: what came in, with each unit's code (for labels). */
export function getEntry(id: string): Promise<Entry> {
  return api.get(`/stock/entries/${encodeURIComponent(id)}`, entrySchema)
}

export function getEntryQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["stock", "entry", id],
    queryFn: () => getEntry(id),
  })
}

/** @example const { data: entry } = useEntry(entryId) */
export function useEntry(id: string) {
  return useQuery(getEntryQueryOptions(id))
}
