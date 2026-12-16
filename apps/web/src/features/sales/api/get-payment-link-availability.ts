import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { PaymentLinkAvailability } from "@/types/api"

import { paymentLinkAvailabilitySchema } from "./payment-link-schemas"

/** `GET /payment-links/availability`: whether this company charges by link. */
export function getPaymentLinkAvailability(): Promise<PaymentLinkAvailability> {
  return api.get("/payment-links/availability", paymentLinkAvailabilitySchema)
}

/**
 * Not under `["sales"]`: a sale waits for what it refetches there, and
 * selling must never wait for this.
 */
export function getPaymentLinkAvailabilityQueryOptions() {
  return queryOptions({
    queryKey: ["payment-links", "availability"],
    queryFn: getPaymentLinkAvailability,
  })
}

/**
 * Whether to offer charging by link: only after the API said so. Unknown
 * (loading, failed) is no.
 *
 * @example const offered = usePaymentLinksOffered()
 */
export function usePaymentLinksOffered(): boolean {
  const availability = useQuery(getPaymentLinkAvailabilityQueryOptions())
  return availability.isSuccess && availability.data.available
}

/** The API just said links are off: ask again before offering one. */
export function refreshAvailability(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: getPaymentLinkAvailabilityQueryOptions().queryKey,
  })
}
