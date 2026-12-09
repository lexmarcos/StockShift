import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { PriceChange } from "@/types/api"

import { priceChangeSchema } from "./schemas"

/** `GET /catalog/variants/{id}/prices`: every sale price it had, newest first. */
export function getVariantPrices(variantId: string): Promise<PriceChange[]> {
  return api.get(
    `/catalog/variants/${encodeURIComponent(variantId)}/prices`,
    z.array(priceChangeSchema)
  )
}

export function getVariantPricesQueryOptions(variantId: string) {
  return queryOptions({
    queryKey: ["variant-prices", variantId],
    queryFn: () => getVariantPrices(variantId),
  })
}

/** @example const { data: history } = useVariantPrices(variant.id) */
export function useVariantPrices(variantId: string) {
  return useQuery(getVariantPricesQueryOptions(variantId))
}
