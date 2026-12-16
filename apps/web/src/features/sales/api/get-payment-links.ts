import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { PaymentLinkPage } from "@/types/api"

import { paymentLinkPageSchema } from "./payment-link-schemas"

/** `givenUp`: the ones she gave up instead of the ones still open. */
export type PaymentLinkFilters = { storeId: string; givenUp: boolean }

/**
 * `GET /payment-links`: a store's links waiting (expired ones too) or paid
 * without a sale, or with `givenUp` those given up, newest first, 30 per
 * page.
 */
export function getPaymentLinks(
  { storeId, givenUp }: PaymentLinkFilters,
  cursor: string | null
): Promise<PaymentLinkPage> {
  const params = new URLSearchParams({ store_id: storeId })
  if (givenUp) params.set("given_up", "true")
  if (cursor) params.set("cursor", cursor)
  return api.get(`/payment-links?${params.toString()}`, paymentLinkPageSchema)
}

export function getPaymentLinksQueryOptions(filters: PaymentLinkFilters) {
  return infiniteQueryOptions({
    queryKey: ["sales", "links", "list", filters],
    queryFn: ({ pageParam }) => getPaymentLinks(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: PaymentLinkPage) => last.next_cursor,
  })
}

/** @example const links = usePaymentLinks({ storeId: store.id, givenUp: false }) */
export function usePaymentLinks(filters: PaymentLinkFilters) {
  return useInfiniteQuery(getPaymentLinksQueryOptions(filters))
}
