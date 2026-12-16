import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { ProductSummary } from "@/types/api"

import { productSummarySchema } from "./schemas"

/**
 * `GET /catalog/products-named`: the products with exactly this name
 * (ignoring case and accents), active first, archived ones included.
 *
 * @example await getProductsNamed("Kaiak Aventura")
 */
export function getProductsNamed(name: string): Promise<ProductSummary[]> {
  const query = new URLSearchParams({ name })
  return api.get(
    `/catalog/products-named?${query.toString()}`,
    z.array(productSummarySchema)
  )
}

/** Under "products", so every catalog write makes it stale. */
export function getProductsNamedQueryOptions(name: string) {
  return queryOptions({
    queryKey: ["products", "named", name],
    queryFn: () => getProductsNamed(name),
  })
}
