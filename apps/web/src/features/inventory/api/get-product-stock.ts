import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { ProductStock } from "@/types/api"

import { productStockSchema } from "./schemas"

/**
 * `GET /stock/products?product_ids=a,b`: units in stock and lots of each
 * product in the stores she reaches, in the order asked (a product of the
 * company with nothing in stock answers zeros). At most 100 ids per call
 * (the API's `MAX_STOCK_PRODUCTS`); a page of the product list has 30.
 */
export function getProductStock(
  productIds: readonly string[]
): Promise<ProductStock[]> {
  const query = new URLSearchParams({ product_ids: productIds.join(",") })
  return api.get(
    `/stock/products?${query.toString()}`,
    z.array(productStockSchema)
  )
}

/**
 * One query per page of the product list: every row of the page asks with
 * the same ids, so TanStack sends one request. Under `["stock", …]`, so any
 * inventory write refreshes it.
 */
export function getProductStockQueryOptions(productIds: readonly string[]) {
  return queryOptions({
    queryKey: ["stock", "products", productIds],
    queryFn: () => getProductStock(productIds),
  })
}

/** @example const stock = useProductStock(pageIds, { enabled: reachesStore }) */
export function useProductStock(
  productIds: readonly string[],
  { enabled }: { enabled: boolean }
) {
  return useQuery({ ...getProductStockQueryOptions(productIds), enabled })
}
