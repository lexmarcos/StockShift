import { api } from "@/lib/api-client"
import type { OldDebtView, VoidOldDebtRequest } from "@/types/api"

import { oldDebtSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

export type VoidOldDebtInput = VoidOldDebtRequest & {
  customerId: string
  oldDebtId: string
}

/**
 * `POST /customers/{id}/old-debts/{old_debt_id}/void` (`sales.cancel`): one
 * recorded by mistake, while no payment settled any of it. No idempotency
 * key: a second try answers 409 "already voided".
 */
export function voidOldDebt({
  customerId,
  oldDebtId,
  ...request
}: VoidOldDebtInput): Promise<OldDebtView> {
  return api.postFor(
    `/customers/${encodeURIComponent(customerId)}/old-debts/${encodeURIComponent(oldDebtId)}/void`,
    request,
    oldDebtSchema
  )
}

/** @example useVoidOldDebt().mutate({ customerId, oldDebtId, reason: null }) */
export function useVoidOldDebt({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<OldDebtView, VoidOldDebtInput>
} = {}) {
  return useSalesMutation(voidOldDebt, mutationConfig)
}
