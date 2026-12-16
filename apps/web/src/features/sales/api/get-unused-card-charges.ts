import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { CardChargePage } from "@/types/api"

import { cardChargePageSchema } from "./charge-schemas"

/**
 * `GET /card-charges?unused=true`: a store's charges that paid no sale and
 * may hold money (approved, or never answered), newest first, 30 per page.
 */
export function getUnusedCardCharges(
  storeId: string,
  cursor: string | null
): Promise<CardChargePage> {
  const params = new URLSearchParams({ store_id: storeId, unused: "true" })
  if (cursor) params.set("cursor", cursor)
  return api.get(`/card-charges?${params.toString()}`, cardChargePageSchema)
}

export function getUnusedCardChargesQueryOptions(storeId: string) {
  return infiniteQueryOptions({
    queryKey: ["sales", "charges", storeId],
    queryFn: ({ pageParam }) => getUnusedCardCharges(storeId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: CardChargePage) => last.next_cursor,
  })
}

/** @example const charges = useUnusedCardCharges(store.id) */
export function useUnusedCardCharges(storeId: string) {
  return useInfiniteQuery(getUnusedCardChargesQueryOptions(storeId))
}
