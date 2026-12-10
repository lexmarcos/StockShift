import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { Store } from "@/types/api"

// `GET /stores` is the inventory's endpoint, but the shell (navigation,
// current store) needs the same list, and shared code can't import a
// feature. So the query lives here, once: the shell and the inventory
// screens share one cache entry and one request. Every inventory write
// invalidates ["stores"], so a store created, archived or a membership
// changed reaches the navigation and the current store right away.

export const storeSchema: z.ZodType<Store> = z.object({
  id: z.string(),
  name: z.string(),
  archived: z.boolean(),
  unit_count: z.number().int(),
})

/** `GET /stores`: the stores this person can reach, by name (owners: all). */
export function getStores(): Promise<Store[]> {
  return api.get("/stores", z.array(storeSchema))
}

export function getStoresQueryOptions() {
  return queryOptions({ queryKey: ["stores", "list"], queryFn: getStores })
}

/**
 * Stores still in use: archived ones take no entries or write-offs, and
 * can't be the current store.
 *
 * @example activeStores(stores.data ?? [])
 */
export function activeStores(stores: readonly Store[]): Store[] {
  return stores.filter((store) => !store.archived)
}
