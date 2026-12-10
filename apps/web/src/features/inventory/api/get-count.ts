import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { Count } from "@/types/api"

import { countSchema } from "./move-schemas"

/**
 * `GET /stock/counts/{id}`: expected, missing and unexpected units (live
 * while open, as recorded once closed).
 */
export function getCount(id: string): Promise<Count> {
  return api.get(`/stock/counts/${encodeURIComponent(id)}`, countSchema)
}

export function getCountQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["stock", "count", id],
    queryFn: () => getCount(id),
  })
}

/** @example const count = useCount(countId) */
export function useCount(id: string) {
  return useQuery(getCountQueryOptions(id))
}
