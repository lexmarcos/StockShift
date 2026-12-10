import {
  infiniteQueryOptions,
  keepPreviousData,
  useInfiniteQuery,
} from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { CustomerPage } from "@/types/api"

import { customerPageSchema } from "./schemas"

export type CustomerFilters = {
  /** Name (accents and case ignored) or phone digits; blank = everyone. */
  search: string
  /** Only archived customers (the API lists one or the other). */
  archived: boolean
}

/**
 * The query string for one page.
 *
 * @example customerListQuery({ search: "maria", archived: false }, null) // "search=maria"
 */
export function customerListQuery(
  filters: CustomerFilters,
  cursor: string | null
): string {
  const params = new URLSearchParams()
  const search = filters.search.trim()
  if (search) params.set("search", search)
  if (filters.archived) params.set("archived", "true")
  if (cursor) params.set("cursor", cursor)
  return params.toString()
}

/** `GET /customers`: one page by name, 30 at a time (company-wide). */
export function getCustomers(
  filters: CustomerFilters,
  cursor: string | null
): Promise<CustomerPage> {
  const query = customerListQuery(filters, cursor)
  return api.get(
    query ? `/customers?${query}` : "/customers",
    customerPageSchema
  )
}

export function getCustomersQueryOptions(filters: CustomerFilters) {
  const key = { search: filters.search.trim(), archived: filters.archived }
  return infiniteQueryOptions({
    queryKey: ["customers", "list", key],
    queryFn: ({ pageParam }) => getCustomers(key, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: CustomerPage) => last.next_cursor,
    // Typing a search keeps the last answer on screen until the next one.
    placeholderData: keepPreviousData,
  })
}

/** @example const customers = useCustomers({ search, archived: false }) */
export function useCustomers(filters: CustomerFilters) {
  return useInfiniteQuery(getCustomersQueryOptions(filters))
}
