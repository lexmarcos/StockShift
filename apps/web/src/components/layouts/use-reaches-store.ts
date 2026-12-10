import { useQuery } from "@tanstack/react-query"

import { getStoresQueryOptions } from "@/lib/reachable-stores"
import type { MeResponse } from "@/types/api"

// The navigation's one question about stores: does this person reach any?
// It reads the shared `GET /stores` query (`lib/reachable-stores.ts`), the
// same cache entry as the current store and the inventory screens: every
// inventory write invalidates ["stores"], and a store created or a
// membership changed shows or hides "Estoque" right away. Only the shell
// chunk imports this (never the router or the login).

/**
 * Whether "Estoque" belongs in the navigation: the person reaches a store,
 * or may create one (`stores.manage`, so a new company's owner finds where
 * to start). False while unknown or failing: the section appears once the
 * answer arrives instead of leading to an empty page.
 *
 * @example const reachesStore = useReachesStore(user)
 */
export function useReachesStore(
  user: Pick<MeResponse, "permissions">
): boolean {
  const stores = useQuery(getStoresQueryOptions())
  if (user.permissions.includes("stores.manage")) return true
  return (stores.data?.length ?? 0) > 0
}
