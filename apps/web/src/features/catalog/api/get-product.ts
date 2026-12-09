import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { Product } from "@/types/api"

import { productSchema } from "./schemas"

/** `GET /catalog/products/{id}`: everything about one product. */
export function getProduct(id: string): Promise<Product> {
  return api.get(`/catalog/products/${encodeURIComponent(id)}`, productSchema)
}

export function getProductQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["products", "detail", id],
    queryFn: () => getProduct(id),
  })
}

/** @example const { data: product } = useProduct(productId) */
export function useProduct(id: string) {
  return useQuery(getProductQueryOptions(id))
}
