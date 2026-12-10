import { api } from "@/lib/api-client"
import type { CreateTransferRequest, Transfer } from "@/types/api"

import { transferSchema } from "./move-schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

/**
 * `POST /stock/transfers`: the units leave the origin (in transit) until
 * the destination receives them. The same idempotency key again answers
 * 200 with the transfer already made, never a second one.
 */
export function createTransfer(
  request: CreateTransferRequest
): Promise<Transfer> {
  return api.postFor("/stock/transfers", request, transferSchema)
}

/** @example useCreateTransfer().mutate({ idempotency_key, from_store_id, to_store_id, unit_codes }) */
export function useCreateTransfer({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<Transfer, CreateTransferRequest>
} = {}) {
  return useInventoryMutation(createTransfer, mutationConfig)
}
