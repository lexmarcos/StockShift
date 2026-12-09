import { api } from "@/lib/api-client"

import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

export type StoreMembersVariables = { storeId: string; userIds: string[] }

/** `PUT /stores/{id}/members`: replaces the whole set. */
export function setStoreMembers({
  storeId,
  userIds,
}: StoreMembersVariables): Promise<void> {
  return api.put(`/stores/${encodeURIComponent(storeId)}/members`, {
    user_ids: userIds,
  })
}

/** @example useSetStoreMembers().mutate({ storeId, userIds }) */
export function useSetStoreMembers({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<void, StoreMembersVariables>
} = {}) {
  return useInventoryMutation(setStoreMembers, mutationConfig)
}
