import { queryOptions, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { UnitDetail } from "@/types/api"

import { unitDetailSchema } from "./schemas"

/** `GET /stock/units/{code}` (422 malformed, 404 unknown or in a store she can't reach). */
export function getUnit(code: string): Promise<UnitDetail> {
  return api.get(`/stock/units/${encodeURIComponent(code)}`, unitDetailSchema)
}

export function getUnitQueryOptions(code: string) {
  return queryOptions({
    queryKey: ["stock", "unit", code],
    queryFn: () => getUnit(code),
  })
}

/** @example const { data: unit } = useUnit("7K3QX9A") */
export function useUnit(code: string) {
  return useQuery(getUnitQueryOptions(code))
}
