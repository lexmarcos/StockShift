import { api } from "@/lib/api-client"
import type { Customer, UpdateCustomerRequest } from "@/types/api"

import { customerSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

export type UpdateCustomerInput = UpdateCustomerRequest & { customerId: string }

/**
 * `PATCH /customers/{id}`: absent fields are kept; a blank `phone` removes
 * it. A phone another customer has is a 409 naming it.
 */
export function updateCustomer({
  customerId,
  ...request
}: UpdateCustomerInput): Promise<Customer> {
  return api.patch(
    `/customers/${encodeURIComponent(customerId)}`,
    request,
    customerSchema
  )
}

/** @example useUpdateCustomer().mutate({ customerId, name: "Maria José" }) */
export function useUpdateCustomer({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<Customer, UpdateCustomerInput>
} = {}) {
  return useSalesMutation(updateCustomer, mutationConfig)
}
