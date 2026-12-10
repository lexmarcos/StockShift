import { api } from "@/lib/api-client"
import { storeSchema } from "@/lib/reachable-stores"
import type { Store } from "@/types/api"

import type { StoreNameInput } from "./create-store"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

export type RenameStoreVariables = StoreNameInput & { storeId: string }

/** `PATCH /stores/{id}`. */
export function renameStore({
  storeId,
  name,
}: RenameStoreVariables): Promise<Store> {
  return api.patch(
    `/stores/${encodeURIComponent(storeId)}`,
    { name },
    storeSchema
  )
}

/** @example useRenameStore().mutate({ storeId, name }) */
export function useRenameStore({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<Store, RenameStoreVariables>
} = {}) {
  return useInventoryMutation(renameStore, mutationConfig)
}
