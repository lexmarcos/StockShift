import { api } from "@/lib/api-client"
import type { Transfer, TransferMissingView } from "@/types/api"

import { transferSchema } from "./move-schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

export type CompleteTransferInput = {
  transferId: string
  /** What happened to the units still in transit; null when none is left. */
  missing: TransferMissingView | null
}

/**
 * `POST /stock/transfers/{id}/complete`: closes the transfer for good.
 * Units still in transit go back to the origin (`return`) or are written
 * off there as lost (`lost`). No idempotency key: a second try answers 409
 * "already completed".
 */
export function completeTransfer({
  transferId,
  missing,
}: CompleteTransferInput): Promise<Transfer> {
  return api.postFor(
    `/stock/transfers/${encodeURIComponent(transferId)}/complete`,
    missing === null ? {} : { missing },
    transferSchema
  )
}

/** @example useCompleteTransfer().mutate({ transferId, missing: "return" }) */
export function useCompleteTransfer({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<Transfer, CompleteTransferInput>
} = {}) {
  return useInventoryMutation(completeTransfer, mutationConfig)
}
