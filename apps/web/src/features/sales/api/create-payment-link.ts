import { api } from "@/lib/api-client"
import type { CreatePaymentLinkRequest, PaymentLink } from "@/types/api"

import { paymentLinkSchema } from "./payment-link-schemas"
import { usePaymentLinkMutation } from "./use-payment-link-mutation"

/**
 * `POST /payment-links`: prices the units, reserves them for 24 h and asks
 * InfinitePay for the address (`url: null` with `url_problem` when it gave
 * none: the link stands). The same key and content again answers the link
 * already made, never a second one.
 */
export function createPaymentLink(
  request: CreatePaymentLinkRequest
): Promise<PaymentLink> {
  return api.postFor("/payment-links", request, paymentLinkSchema)
}

/** @example useCreatePaymentLink().mutate(linkRequest(draft)) */
export function useCreatePaymentLink() {
  return usePaymentLinkMutation(createPaymentLink)
}
