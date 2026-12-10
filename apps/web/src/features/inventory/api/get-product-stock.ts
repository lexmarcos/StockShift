import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { ProductStock } from "@/types/api"

import { productStockSchema } from "./schemas"

/**
 * `GET /stock/products?product_ids=a,b&store_id=s`: units in stock and lots
 * of each product in store `storeId` (the current store), in the order
 * asked (a product of the company with nothing there answers zeros; so
 * does a store she can't reach). At most 100 ids per call (the API's
 * `MAX_STOCK_PRODUCTS`); a page of the product list has 30.
 */
export function getProductStock(
  productIds: readonly string[],
  storeId: string
): Promise<ProductStock[]> {
  const query = new URLSearchParams({
    product_ids: productIds.join(","),
    store_id: storeId,
  })
  return api.get(
    `/stock/products?${query.toString()}`,
    z.array(productStockSchema)
  )
}

/**
 * One query per page of the product list and store: every row of the page
 * asks with the same ids, so TanStack sends one request; switching the
 * current store asks again. Under `["stock", …]`, so any inventory write
 * refreshes it.
 */
export function getProductStockQueryOptions(
  productIds: readonly string[],
  storeId: string
) {
  return queryOptions({
    queryKey: ["stock", "products", storeId, productIds],
    queryFn: () => getProductStock(productIds, storeId),
  })
}

/** @example const stock = useProductStock(pageIds, store.id) */
export function useProductStock(
  productIds: readonly string[],
  storeId: string
) {
  return useQuery(getProductStockQueryOptions(productIds, storeId))
}
