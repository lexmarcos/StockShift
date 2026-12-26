import { useQueries } from "@tanstack/react-query"

import type { WriteOffReason } from "@/types/api"

import { getUnitQueryOptions } from "../api/get-unit"

/**
 * With the reason "Vencido", which of the labels read are of units that
 * haven't expired, from the reads the list's rows already make; `checking`
 * while one is on its way. Nothing for the other reasons.
 *
 * @example const { count, checking } = useUnitsNotExpired(codes, choice.reason)
 */
export function useUnitsNotExpired(
  codes: readonly string[],
  reason: WriteOffReason | null
) {
  const asked = reason === "expired" ? codes : []
  return useQueries({
    queries: asked.map((code) => getUnitQueryOptions(code)),
    combine: (units) => ({
      count: units.filter((unit) => unit.data && !unit.data.expired).length,
      checking: units.some((unit) => unit.isPending),
    }),
  })
}
