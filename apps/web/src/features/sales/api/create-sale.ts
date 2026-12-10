import { api } from "@/lib/api-client"
import type { CreateSaleRequest, Sale } from "@/types/api"

import { saleSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

/**
 * `POST /sales`: sells units in stock in one store. The server prices them
 * (the store's price now), applies the discount and checks the payments
 * add up to its total. The same idempotency key again answers 200 with the
 * sale already made, never a second one.
 */
export function createSale(request: CreateSaleRequest): Promise<Sale> {
  return api.postFor("/sales", request, saleSchema)
}

/** @example useCreateSale().mutate({ store_id, idempotency_key, unit_codes, payments }) */
export function useCreateSale({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<Sale, CreateSaleRequest>
} = {}) {
  return useSalesMutation(createSale, mutationConfig)
}
