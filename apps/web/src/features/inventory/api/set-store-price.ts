import { api } from "@/lib/api-client"

import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

/** `cents: null` = back to the catalog's default price. */
export type StorePriceVariables = {
  storeId: string
  variantId: string
  cents: number | null
}

/**
 * `PUT /stores/{id}/prices/{variant}` (this store's price) or `DELETE` (use
 * the default again). The API records both in the price history.
 */
export function setStorePrice({
  storeId,
  variantId,
  cents,
}: StorePriceVariables): Promise<void> {
  const path = `/stores/${encodeURIComponent(storeId)}/prices/${encodeURIComponent(variantId)}`
  if (cents === null) return api.delete(path)
  return api.put(path, { sale_price_cents: cents })
}

/** @example useSetStorePrice().mutate({ storeId, variantId, cents: 4290 }) */
export function useSetStorePrice({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<void, StorePriceVariables>
} = {}) {
  return useInventoryMutation(setStorePrice, mutationConfig)
}
