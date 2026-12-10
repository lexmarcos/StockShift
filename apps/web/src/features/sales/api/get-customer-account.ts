import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { CustomerAccount } from "@/types/api"

import { customerAccountSchema } from "./schemas"

/**
 * `GET /customers/{id}/account`: the customer's fiado in her stores —
 * balance, the late part, every installment (paid and cancelled too) in
 * the order payments settle them, and the payments received with what
 * each settled.
 */
export function getCustomerAccount(id: string): Promise<CustomerAccount> {
  return api.get(
    `/customers/${encodeURIComponent(id)}/account`,
    customerAccountSchema
  )
}

// Under `["customers"]`: every sales write (a sale, a payment, a
// cancellation) invalidates it (`use-sales-mutation.ts`).
export function getCustomerAccountQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["customers", "account", id],
    queryFn: () => getCustomerAccount(id),
  })
}

/** @example const account = useCustomerAccount(customerId) */
export function useCustomerAccount(id: string) {
  return useQuery(getCustomerAccountQueryOptions(id))
}
