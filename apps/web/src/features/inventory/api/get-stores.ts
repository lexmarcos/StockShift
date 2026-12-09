import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { Store } from "@/types/api"

import { storeSchema } from "./schemas"

/** `GET /stores`: the stores this person can reach, by name (owners: all). */
export function getStores(): Promise<Store[]> {
  return api.get("/stores", z.array(storeSchema))
}

export function getStoresQueryOptions() {
  return queryOptions({ queryKey: ["stores", "list"], queryFn: getStores })
}

/** @example const { data: stores } = useStores() */
export function useStores() {
  return useQuery(getStoresQueryOptions())
}

/**
 * Stores still in use: archived ones take no entries or write-offs.
 *
 * @example activeStores(stores.data ?? [])
 */
export function activeStores(stores: readonly Store[]): Store[] {
  return stores.filter((store) => !store.archived)
}
