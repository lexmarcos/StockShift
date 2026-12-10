import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { TransferPage, TransferStatus } from "@/types/api"

import { transferPageSchema } from "./move-schemas"

export type TransferFilters = {
  /** From or to this store; null = every store she reaches. */
  storeId: string | null
  status: TransferStatus
}

/**
 * The query string for one page.
 *
 * @example transferListQuery({ storeId: "s1", status: "in_transit" }, null) // "status=in_transit&store_id=s1"
 */
export function transferListQuery(
  filters: TransferFilters,
  cursor: string | null
): string {
  const params = new URLSearchParams({ status: filters.status })
  if (filters.storeId) params.set("store_id", filters.storeId)
  if (cursor) params.set("cursor", cursor)
  return params.toString()
}

/** `GET /stock/transfers`: one page, newest first, from or to her stores. */
export function getTransfers(
  filters: TransferFilters,
  cursor: string | null
): Promise<TransferPage> {
  const query = transferListQuery(filters, cursor)
  return api.get(`/stock/transfers?${query}`, transferPageSchema)
}

export function getTransfersQueryOptions(filters: TransferFilters) {
  return infiniteQueryOptions({
    queryKey: ["stock", "transfers", filters],
    queryFn: ({ pageParam }) => getTransfers(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: TransferPage) => last.next_cursor,
  })
}

/** @example const open = useTransfers({ storeId: null, status: "in_transit" }) */
export function useTransfers(filters: TransferFilters) {
  return useInfiniteQuery(getTransfersQueryOptions(filters))
}
