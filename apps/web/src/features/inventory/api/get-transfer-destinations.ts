import { queryOptions, useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { api } from "@/lib/api-client"
import type { StoreRef } from "@/types/api"

import { storeRefSchema } from "./schemas"

/**
 * `GET /stock/transfer-destinations`: every active store of the company,
 * by name, including stores she can't reach (a transfer may go there).
 */
export function getTransferDestinations(): Promise<StoreRef[]> {
  return api.get("/stock/transfer-destinations", z.array(storeRefSchema))
}

export function getTransferDestinationsQueryOptions() {
  return queryOptions({
    queryKey: ["stores", "transfer-destinations"],
    queryFn: getTransferDestinations,
  })
}

/** @example const destinations = useTransferDestinations() */
export function useTransferDestinations() {
  return useQuery(getTransferDestinationsQueryOptions())
}
