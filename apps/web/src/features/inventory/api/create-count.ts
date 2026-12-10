import { api } from "@/lib/api-client"
import type { Count, CreateCountRequest } from "@/types/api"

import { countSchema } from "./move-schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

/**
 * `POST /stock/counts`: opens a count in a store. One open count per store
 * (409 names the open one); the same key again answers 200 with its count.
 */
export function createCount(request: CreateCountRequest): Promise<Count> {
  return api.postFor("/stock/counts", request, countSchema)
}

/** @example useCreateCount().mutate({ store_id, idempotency_key }) */
export function useCreateCount({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<Count, CreateCountRequest>
} = {}) {
  return useInventoryMutation(createCount, mutationConfig)
}
