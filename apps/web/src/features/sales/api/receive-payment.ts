import { api } from "@/lib/api-client"
import { earlierRecordId } from "@/lib/sent-request"
import type { ReceivedPayment } from "@/types/api"

import { paymentMadeBy, type PaymentRequest } from "../utils/waiting-payment"
import { getCustomerAccount } from "./get-customer-account"
import { receivedPaymentSchema } from "./schemas"

/**
 * `POST /customers/{id}/payments`: what the customer paid towards their
 * fiado, received in `store_id` (the current store). The API settles their
 * open installments of her stores, oldest due date first, the last one
 * partly when short, and refuses more than they owe (422 naming both). The
 * same request again answers 200 with the same receipt; another one with
 * its idempotency key is a 409 naming the payment it made.
 */
export function receivePayment({
  customerId,
  ...request
}: PaymentRequest): Promise<ReceivedPayment> {
  return api.postFor(
    `/customers/${encodeURIComponent(customerId)}/payments`,
    request,
    receivedPaymentSchema
  )
}

/**
 * Sends a payment, or sends it again (`retry`). A retry names the day of
 * the first send, which had left it to the API's clock: when those were
 * different days (midnight) the API refuses it, naming the payment the
 * first send made. It is this one, so it is the answer.
 *
 * @example const receipt = await sendPayment(waiting, true)
 */
export async function sendPayment(
  request: PaymentRequest,
  retry: boolean
): Promise<ReceivedPayment> {
  try {
    return await receivePayment(request)
  } catch (error) {
    const earlierId = earlierRecordId(error, "payment")
    if (!retry || earlierId === null) throw error
    const { payments } = await getCustomerAccount(request.customerId)
    const earlier = payments.find((payment) => payment.id === earlierId)
    if (earlier && paymentMadeBy(request, earlier)) return earlier
    throw error
  }
}
