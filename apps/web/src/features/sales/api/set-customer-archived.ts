import { api } from "@/lib/api-client"
import type { Customer } from "@/types/api"

import { customerSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

export type CustomerArchiveInput = { customerId: string; archived: boolean }

/**
 * `POST /customers/{id}/archive|unarchive`: an archived customer can't be
 * named on a new sale; their sales stay. Reversible.
 */
export function setCustomerArchived({
  customerId,
  archived,
}: CustomerArchiveInput): Promise<Customer> {
  const action = archived ? "archive" : "unarchive"
  return api.postFor(
    `/customers/${encodeURIComponent(customerId)}/${action}`,
    undefined,
    customerSchema
  )
}

/** @example useSetCustomerArchived().mutate({ customerId, archived: true }) */
export function useSetCustomerArchived({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<Customer, CustomerArchiveInput>
} = {}) {
  return useSalesMutation(setCustomerArchived, mutationConfig)
}
