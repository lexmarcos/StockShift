import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { SalePage, SaleStatusView } from "@/types/api"

import { salePageSchema } from "./schemas"

export type SaleFilters = {
  /** This store's sales; null = every store she reaches. */
  storeId: string | null
  /** One customer's purchases. */
  customerId?: string | null
  status?: SaleStatusView | null
}

/**
 * The query string for one page.
 *
 * @example saleListQuery({ storeId: "s1" }, null) // "store_id=s1"
 */
export function saleListQuery(
  filters: SaleFilters,
  cursor: string | null
): string {
  const params = new URLSearchParams()
  if (filters.storeId) params.set("store_id", filters.storeId)
  if (filters.customerId) params.set("customer_id", filters.customerId)
  if (filters.status) params.set("status", filters.status)
  if (cursor) params.set("cursor", cursor)
  return params.toString()
}

/** `GET /sales`: one page, newest first, of the stores she reaches. */
export function getSales(
  filters: SaleFilters,
  cursor: string | null
): Promise<SalePage> {
  const query = saleListQuery(filters, cursor)
  return api.get(query ? `/sales?${query}` : "/sales", salePageSchema)
}

export function getSalesQueryOptions(filters: SaleFilters) {
  return infiniteQueryOptions({
    queryKey: ["sales", "list", filters],
    queryFn: ({ pageParam }) => getSales(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: SalePage) => last.next_cursor,
  })
}

/** @example const sales = useSales({ storeId: store.id }) */
export function useSales(filters: SaleFilters) {
  return useInfiniteQuery(getSalesQueryOptions(filters))
}
