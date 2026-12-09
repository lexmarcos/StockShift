import { useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { MeResponse } from "@/types/api"

// The navigation's one question about stores: does this person reach any?
// Shared code can't use the inventory feature's `GET /stores` query, so it
// asks with a schema of its own under the same "stores" prefix: every
// inventory write invalidates ["stores"], and a store created or a
// membership changed shows or hides "Estoque" right away. Only the shell
// chunk imports this (never the router or the login).

const reachableStores = z.array(z.object({ id: z.string() }))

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
  const stores = useQuery({
    queryKey: ["stores", "nav"],
    queryFn: () => api.get("/stores", reachableStores),
  })
  if (user.permissions.includes("stores.manage")) return true
  return (stores.data?.length ?? 0) > 0
}
