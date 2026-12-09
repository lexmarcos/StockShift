import { api } from "@/lib/api-client"
import type { CreateWriteOffRequest, WriteOff } from "@/types/api"

import { writeOffSchema } from "./schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

/**
 * `POST /stock/write-offs`: every unit must be in stock in that store, or
 * 409 names the first one that isn't and why.
 */
export function createWriteOff(
  request: CreateWriteOffRequest
): Promise<WriteOff> {
  return api.postFor("/stock/write-offs", request, writeOffSchema)
}

/** @example useCreateWriteOff().mutate({ idempotency_key, store_id, unit_codes, reason }) */
export function useCreateWriteOff({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<WriteOff, CreateWriteOffRequest>
} = {}) {
  return useInventoryMutation(createWriteOff, mutationConfig)
}
