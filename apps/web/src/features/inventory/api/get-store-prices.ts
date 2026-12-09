import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { StorePrice } from "@/types/api"

import { storePriceSchema } from "./schemas"

/**
 * `GET /stores/{id}/prices?variant_ids=a,b`: the effective price of each
 * variant in the store. RECONCILE AT MERGE: the list goes comma-separated
 * (the contract writes `variant_ids=…`); follow the API's encoding.
 */
export function getStorePrices(
  storeId: string,
  variantIds: readonly string[]
): Promise<StorePrice[]> {
  const query = new URLSearchParams({ variant_ids: variantIds.join(",") })
  return api.get(
    `/stores/${encodeURIComponent(storeId)}/prices?${query.toString()}`,
    z.array(storePriceSchema)
  )
}

export function getStorePricesQueryOptions(
  storeId: string,
  variantIds: readonly string[]
) {
  return queryOptions({
    queryKey: ["stores", "prices", storeId, variantIds.toSorted()],
    queryFn: () => getStorePrices(storeId, variantIds),
  })
}
