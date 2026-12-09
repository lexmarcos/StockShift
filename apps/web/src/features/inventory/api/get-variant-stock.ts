import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { VariantStock } from "@/types/api"

import { variantStockSchema } from "./schemas"

/** `GET /stock/variants/{id}`: price, stock and lots in each store she can reach. */
export function getVariantStock(variantId: string): Promise<VariantStock> {
  return api.get(
    `/stock/variants/${encodeURIComponent(variantId)}`,
    variantStockSchema
  )
}

export function getVariantStockQueryOptions(variantId: string) {
  return queryOptions({
    queryKey: ["stock", "variant", variantId],
    queryFn: () => getVariantStock(variantId),
  })
}

/** @example const { data: stock } = useVariantStock(variantId) */
export function useVariantStock(variantId: string) {
  return useQuery(getVariantStockQueryOptions(variantId))
}
