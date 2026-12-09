import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { StoreMember } from "@/types/api"

import { storeMemberSchema } from "./schemas"

/** `GET /stores/{id}/members`: who works in the store. */
export function getStoreMembers(storeId: string): Promise<StoreMember[]> {
  return api.get(
    `/stores/${encodeURIComponent(storeId)}/members`,
    z.array(storeMemberSchema)
  )
}

export function getStoreMembersQueryOptions(storeId: string) {
  return queryOptions({
    queryKey: ["stores", "members", storeId],
    queryFn: () => getStoreMembers(storeId),
  })
}

/** @example const { data: members } = useStoreMembers(store.id) */
export function useStoreMembers(storeId: string) {
  return useQuery(getStoreMembersQueryOptions(storeId))
}
