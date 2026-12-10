import { api } from "@/lib/api-client"
import type { CloseCountRequest, Count } from "@/types/api"

import { countSchema } from "./move-schemas"
import {
  useInventoryMutation,
  type InventoryMutationConfig,
} from "./use-inventory-mutation"

export type CloseCountInput = CloseCountRequest & { countId: string }

/**
 * `POST /stock/counts/{id}/close`: records the outcome for good and applies
 * the decision (missing written off or kept; units of her other stores
 * brought here). No idempotency key: a second try answers 409 "already
 * closed".
 */
export function closeCount({
  countId,
  ...decision
}: CloseCountInput): Promise<Count> {
  return api.postFor(
    `/stock/counts/${encodeURIComponent(countId)}/close`,
    decision,
    countSchema
  )
}

/** @example useCloseCount().mutate({ countId, missing: "keep", bring_here: false }) */
export function useCloseCount({
  mutationConfig,
}: {
  mutationConfig?: InventoryMutationConfig<Count, CloseCountInput>
} = {}) {
  return useInventoryMutation(closeCount, mutationConfig)
}
