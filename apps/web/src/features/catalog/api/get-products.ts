import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { ProductListQuery, ProductPage } from "@/types/api"

import { productPageSchema } from "./schemas"

export const PRODUCTS_PAGE_SIZE = 30

/** The list's filters (the query minus paging), kept in the URL. */
export type ProductFilters = Pick<
  ProductListQuery,
  "search" | "brand_id" | "category_id" | "tag" | "archived"
>

/**
 * The query string for one page: only the filters in use, so the cache key
 * and the URL stay the same for "no filter" however it was reached.
 *
 * @example productsQueryString({ search: "kaiak" }, null) // "search=kaiak&limit=30"
 */
export function productsQueryString(
  filters: ProductFilters,
  cursor: string | null
): string {
  const params = new URLSearchParams()
  const search = filters.search?.trim()
  if (search) params.set("search", search)
  if (filters.brand_id) params.set("brand_id", filters.brand_id)
  if (filters.category_id) params.set("category_id", filters.category_id)
  if (filters.tag) params.set("tag", filters.tag)
  if (filters.archived) params.set("archived", "true")
  if (cursor) params.set("cursor", cursor)
  params.set("limit", String(PRODUCTS_PAGE_SIZE))
  return params.toString()
}

/** `GET /catalog/products`: one page of products matching `filters`. */
export function getProducts(
  filters: ProductFilters,
  cursor: string | null
): Promise<ProductPage> {
  return api.get(
    `/catalog/products?${productsQueryString(filters, cursor)}`,
    productPageSchema
  )
}

/** Key prefix of every product list (any filter), for invalidation. */
export const PRODUCT_LISTS_KEY = ["products", "list"] as const

export function getProductsQueryOptions(filters: ProductFilters) {
  return infiniteQueryOptions({
    queryKey: [...PRODUCT_LISTS_KEY, filters],
    queryFn: ({ pageParam }) => getProducts(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: ProductPage) => last.next_cursor,
  })
}

/** @example const products = useProducts({ search: "kaiak" }) */
export function useProducts(filters: ProductFilters) {
  return useInfiniteQuery(getProductsQueryOptions(filters))
}
