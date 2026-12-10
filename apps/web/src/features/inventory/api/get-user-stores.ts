import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import { storeSchema } from "@/lib/reachable-stores"
import type { Store } from "@/types/api"

/** `GET /users/{id}/stores`: the stores a teammate works in (user edit screen). */
export function getUserStores(userId: string): Promise<Store[]> {
  return api.get(
    `/users/${encodeURIComponent(userId)}/stores`,
    z.array(storeSchema)
  )
}

export function getUserStoresQueryOptions(userId: string) {
  return queryOptions({
    queryKey: ["stores", "user", userId],
    queryFn: () => getUserStores(userId),
  })
}

/** @example const { data: stores } = useUserStores(user.id) */
export function useUserStores(userId: string) {
  return useQuery(getUserStoresQueryOptions(userId))
}
