import { api } from "@/lib/api-client"
import type { CountProgress } from "@/types/api"

import { countProgressSchema } from "./move-schemas"

/**
 * `POST /stock/counts/{id}/scans`: records what was found and returns the
 * tally. A code scanned before is a no-op (a retry is safe); an unknown
 * code is a 404, a closed count a 409. Sent one code at a time while the
 * camera stays open; the count refetches when the scanner closes.
 *
 * @example await scanCountUnits("c-1", ["7K3QX9M"])
 */
export function scanCountUnits(
  countId: string,
  unitCodes: string[]
): Promise<CountProgress> {
  return api.postFor(
    `/stock/counts/${encodeURIComponent(countId)}/scans`,
    { unit_codes: unitCodes },
    countProgressSchema
  )
}
