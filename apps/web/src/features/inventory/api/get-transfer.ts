import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { Transfer } from "@/types/api"

import { transferSchema } from "./move-schemas"

/** `GET /stock/transfers/{id}`: every unit and where it stands (both sides read it). */
export function getTransfer(id: string): Promise<Transfer> {
  return api.get(`/stock/transfers/${encodeURIComponent(id)}`, transferSchema)
}

export function getTransferQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["stock", "transfer", id],
    queryFn: () => getTransfer(id),
  })
}

/** @example const transfer = useTransfer(transferId) */
export function useTransfer(id: string) {
  return useQuery(getTransferQueryOptions(id))
}
