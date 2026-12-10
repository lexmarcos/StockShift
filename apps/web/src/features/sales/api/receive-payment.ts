import { api } from "@/lib/api-client"
import type { CustomerPaymentRequest, ReceivedPayment } from "@/types/api"

import { receivedPaymentSchema } from "./schemas"
import {
  useSalesMutation,
  type SalesMutationConfig,
} from "./use-sales-mutation"

export type ReceivePaymentInput = CustomerPaymentRequest & {
  customerId: string
}

/**
 * `POST /customers/{id}/payments`: what the customer paid towards their
 * fiado, received in `store_id` (the current store). The API settles their
 * open installments of her stores, oldest due date first, the last one
 * partly when short, and refuses more than they owe (422 naming both). The
 * same idempotency key again answers 200 with the same receipt.
 */
export function receivePayment({
  customerId,
  ...request
}: ReceivePaymentInput): Promise<ReceivedPayment> {
  return api.postFor(
    `/customers/${encodeURIComponent(customerId)}/payments`,
    request,
    receivedPaymentSchema
  )
}

/** @example useReceivePayment().mutate({ customerId, store_id, idempotency_key, method: "pix", amount_cents: 5000 }) */
export function useReceivePayment({
  mutationConfig,
}: {
  mutationConfig?: SalesMutationConfig<ReceivedPayment, ReceivePaymentInput>
} = {}) {
  return useSalesMutation(receivePayment, mutationConfig)
}
