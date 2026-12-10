import { api } from "@/lib/api-client"
import type { CancelSaleRequest, Sale } from "@/types/api"

import { saleSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

export type CancelSaleInput = CancelSaleRequest & { saleId: string }

/**
 * `POST /sales/{id}/cancel`: the whole sale. Its units go back in stock in
 * its store; the refunds (by method) must add up to what was received. No
 * idempotency key: a second try answers 409 "already cancelled".
 */
export function cancelSale({
  saleId,
  ...request
}: CancelSaleInput): Promise<Sale> {
  return api.postFor(
    `/sales/${encodeURIComponent(saleId)}/cancel`,
    request,
    saleSchema
  )
}

/** @example useCancelSale().mutate({ saleId, refunds: [{ method: "pix", amount_cents: 15990 }] }) */
export function useCancelSale({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<Sale, CancelSaleInput>
} = {}) {
  return useSalesMutation(cancelSale, mutationConfig)
}
