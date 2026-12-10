import { useQuery } from "@tanstack/react-query"

import { getStoresQueryOptions } from "@/lib/reachable-stores"

/**
 * `GET /stores`: the stores this person can reach (owners: all). The query
 * lives in `lib/reachable-stores.ts`, shared with the shell's navigation
 * and current store: one cache entry, one request.
 *
 * @example const { data: stores } = useStores()
 */
export function useStores() {
  return useQuery(getStoresQueryOptions())
}
