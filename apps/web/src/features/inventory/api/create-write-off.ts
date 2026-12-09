import { api } from "@/lib/api-client"

import type { NewWriteOffRequest, WriteOff } from "../types"
import { writeOffSchema } from "./schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

/**
 * `POST /stock/write-offs`: every unit must be in stock in that store, or
 * 409 names the first one that isn't and why.
 */
export function createWriteOff(request: NewWriteOffRequest): Promise<WriteOff> {
  return api.postFor("/stock/write-offs", request, writeOffSchema)
}

/** @example useCreateWriteOff().mutate({ idempotency_key, store_id, unit_codes, reason }) */
export function useCreateWriteOff({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<WriteOff, NewWriteOffRequest>
} = {}) {
  return useInventoryMutation(createWriteOff, mutationConfig)
}
