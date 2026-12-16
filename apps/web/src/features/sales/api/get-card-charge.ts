import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { CardCharge } from "@/types/api"

import { cardChargeSchema } from "./charge-schemas"

/** `GET /card-charges/{id}`: where it stands, with the codes InfinitePay's app brought back, if any. */
export function getCardCharge(id: string): Promise<CardCharge> {
  return api.get(`/card-charges/${encodeURIComponent(id)}`, cardChargeSchema)
}

// Under `["sales"]`, so every sales write refreshes it.
export function getCardChargeQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["sales", "charge", id],
    queryFn: () => getCardCharge(id),
  })
}

/**
 * One charge. `pollMs` reads it again every so often until it has codes or
 * an answer (`false` = only when the page comes back); a page off screen
 * never polls. `null` reads nothing.
 *
 * @example useCardCharge(charge.id, { pollMs: 2000 })
 */
export function useCardCharge(
  id: string | null,
  { pollMs = false }: { pollMs?: number | false } = {}
) {
  return useQuery({
    ...getCardChargeQueryOptions(id ?? ""),
    enabled: id !== null,
    refetchInterval: (query) => {
      const { data } = query.state
      return data && (data.codes || data.status !== "open") ? false : pollMs
    },
  })
}
