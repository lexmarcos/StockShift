import type { QueryClient, QueryKey } from "@tanstack/react-query"

import { getBrandsQueryOptions } from "./get-brands"
import { getCategoriesQueryOptions } from "./get-categories"
import { getTagsQueryOptions } from "./get-tags"

// Catalog data is one web: a product write changes the brand, category and
// tag counts; a rename changes how every product list and detail reads; a
// price change adds to a variant's history. So every catalog write
// refetches all of it. Only queries on screen refetch at once; the rest
// are just marked stale.
const CATALOG_KEYS: readonly QueryKey[] = [
  ["products"],
  ["variant-prices"],
  getBrandsQueryOptions().queryKey,
  getCategoriesQueryOptions().queryKey,
  getTagsQueryOptions().queryKey,
]

/**
 * Refetches the catalog after a write.
 *
 * @example await invalidateCatalog(queryClient)
 */
export function invalidateCatalog(queryClient: QueryClient): Promise<unknown> {
  return Promise.all(
    CATALOG_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
  )
}
