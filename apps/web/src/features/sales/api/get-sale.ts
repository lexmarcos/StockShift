import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { Sale } from "@/types/api"

import { saleSchema } from "./schemas"

/** `GET /sales/{id}`: lines, payments, customer, seller, cancellation (404 outside her stores). */
export function getSale(id: string): Promise<Sale> {
  return api.get(`/sales/${encodeURIComponent(id)}`, saleSchema)
}

export function getSaleQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["sales", "detail", id],
    queryFn: () => getSale(id),
  })
}

/** @example const sale = useSale(saleId) */
export function useSale(id: string) {
  return useQuery(getSaleQueryOptions(id))
}
