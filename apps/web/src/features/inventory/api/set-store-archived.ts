import { api } from "@/lib/api-client"
import { storeSchema } from "@/lib/reachable-stores"
import type { Store } from "@/types/api"

import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

export type StoreArchiveVariables = { storeId: string; archived: boolean }

/**
 * `POST /stores/{id}/archive` or `/unarchive`. Archiving is refused (409)
 * while the store has units in stock.
 */
export function setStoreArchived({
  storeId,
  archived,
}: StoreArchiveVariables): Promise<Store> {
  const action = archived ? "archive" : "unarchive"
  return api.postFor(
    `/stores/${encodeURIComponent(storeId)}/${action}`,
    undefined,
    storeSchema
  )
}

/** @example useSetStoreArchived().mutate({ storeId, archived: true }) */
export function useSetStoreArchived({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<Store, StoreArchiveVariables>
} = {}) {
  return useInventoryMutation(setStoreArchived, mutationConfig)
}
