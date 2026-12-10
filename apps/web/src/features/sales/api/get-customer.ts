import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { Customer } from "@/types/api"

import { customerSchema } from "./schemas"

/** `GET /customers/{id}` (archived ones too). */
export function getCustomer(id: string): Promise<Customer> {
  return api.get(`/customers/${encodeURIComponent(id)}`, customerSchema)
}

export function getCustomerQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["customers", "detail", id],
    queryFn: () => getCustomer(id),
  })
}

/** @example const customer = useCustomer(customerId) */
export function useCustomer(id: string) {
  return useQuery(getCustomerQueryOptions(id))
}
